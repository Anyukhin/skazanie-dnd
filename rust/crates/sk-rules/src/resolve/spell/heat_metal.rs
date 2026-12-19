//! «Раскалённый металл» PHB 2014. Урон не зависит от спасброска.
//! Спасбросок определяет, останется ли удерживаемый предмет в руке.

use serde_json::{json, Value};
use sk_core::{game, js};
use sk_director::loot_containers::{thrown_weapon_drop_draft, ThrownWeaponInfo};

use super::common::{hp_after_zero, payload_with, slot_level_of, Cast};
use crate::checks::saves::saving_throw_succeeded;
use crate::command::rules::rule_ids;
use crate::core::{command_with, command_with_rules, event_from};
use crate::pause::{rule, Flow, Interrupt};
use crate::resolve::Resolve;
use crate::spells::heat_metal::{link, require_contact, Contact, PENALTY, SPELL};
use crate::tactical_geometry::{actor_point, point_json};

pub(super) fn cast_spell(r: &mut Resolve<'_>, cast: &Cast) -> Flow {
    let [target] = cast.affected.as_slice() else {
        return Err(rule("Для нагрева требуется один противник с металлической вещью", "HEAT_METAL_TARGET_REQUIRED"));
    };
    let state = r.state.clone();
    let target = game::actor_id(target);
    let contact = require_contact(&state, &target)?;
    let timing = crate::conditions::spell_timed_condition_payload(&state, &cast.command, &cast.spell, cast.metamagic.contains("metamagic-extended"));
    let level = slot_level_of(&cast.spell, &cast.command);
    let condition = payload_with(&Value::Object(timing), json!({
        "condition": SPELL, "source_actor": cast.actor_id, "effect_id": cast.effect_id,
        "spell_id": SPELL, "slot_level": level, "save_dc": cast.spell_save_dc,
        "continuation_version": 1, "source_item_id": contact.key,
        "continuation_damage_type": cast.damage_type,
        "recurring_skip_turn_key": crate::areas::consequences::area_trigger_turn_key(&state)
    }));
    let source = command_with(&command_with_rules(&r.command, &[rule_ids::CONCENTRATION]), "visibility", json!("gm_only"));
    r.events.push(event_from(&source, "ConditionAdded", Some(condition.clone()), Some(&json!([target]))));
    apply_heat(r, &target, contact, &condition, false)
}

pub(crate) fn repeat(r: &mut Resolve<'_>, caster: &str) -> Flow {
    let state = r.state.clone();
    let Some(link) = link(&state, caster) else {
        return Err(rule("Предмет больше не нагревается", "HEAT_METAL_NOT_ACTIVE"));
    };
    apply_heat(r, link.target, link.contact, link.condition, true)
}

fn apply_heat(r: &mut Resolve<'_>, target: &str, contact: Contact<'_>, condition: &Value, repeat: bool) -> Flow {
    let state = r.state.clone();
    let effect = &condition["effect_id"];
    let caster = &condition["source_actor"];
    let level = js::safe_int(condition.get("slot_level"), 2).clamp(2, 9);
    let purpose = if repeat { "spell_continuation_damage:heat-metal" } else { "spell_damage:heat-metal" };
    let roll = r.spell_roll(json!(format!("{level}d8")), purpose)?;
    r.rolls.push(roll.clone());
    r.push_die(roll.clone());
    let resolved = r.resolve_damage_payload(&state, target, roll["total"].clone(), &condition["continuation_damage_type"], None, None)?;
    let damage = r.prepare_elemental_reaction_damage(&state, target, resolved, None, None)?;
    let payload = payload_with(&damage, json!({ "spell_id": SPELL, "effect_id": effect, "continuation": repeat }));
    r.push_ruled(&[rule_ids::DAMAGE], "DamageApplied", payload, json!([target]));
    let defeated = hp_after_zero(&damage);
    if defeated {
        let before = super::common::fold_but_last(&state, &r.events)?;
        r.push_zero_hp(&before, target, &damage, false);
    }
    let hurt = js::safe_int(damage.get("applied_amount"), 0) > 0 || js::safe_int(damage.get("temporary_hp_absorbed"), 0) > 0;
    let dropped = if hurt && !defeated {
        let saved = save(r, target, js::safe_int(condition.get("save_dc"), 10), repeat)?;
        if !saved && !contact.worn {
            drop_weapon(r, target, contact)?;
            true
        } else {
            r.push_ruled(&[rule_ids::CONDITIONS], "ConditionAdded", json!({
                "condition": PENALTY, "spell_id": SPELL, "source_actor": caster,
                "duration": "until-source-next-turn", "effect_id": effect,
            }), json!([target]));
            false
        }
    } else {
        false
    };
    if dropped || defeated {
        r.push_ruled(&[rule_ids::CONCENTRATION], "ConcentrationEnded", json!({
            "spell_id": SPELL, "effect_id": effect, "reason": if dropped { "item-dropped" } else { "target-defeated" }
        }), json!([caster]));
    }
    Ok(())
}

fn save(r: &mut Resolve<'_>, target: &str, dc: i64, repeat: bool) -> Result<bool, Interrupt> {
    let state = r.state.clone();
    let target_id = json!(target);
    let bonus = r.area_save_modifier_for(&state, Some(&target_id))?;
    r.events.extend(bonus.events);
    let modifier = game::find_actor(&state, target).map_or(0, |actor| game::ability_modifier(actor, "con")) + bonus.modifier;
    let fortune = game::has_condition(&state, target, "silvery-fortune");
    let save = r.spell_save(&state, target, json!({
        "ability": "con", "modifier": modifier, "difficulty": dc, "purpose": "spell_save:heat-metal:con",
        "visibility": r.visibility(), "advantage": fortune, "resistanceEligible": true
    }))?;
    if fortune {
        r.events.push(crate::spells::enervation::remove_silvery_fortune_event(&r.command, &state, target, None));
    }
    let saved = saving_throw_succeeded(Some(&save), dc as f64);
    let payload = payload_with(&save, json!({ "spell_id": SPELL, "ability": "con", "difficulty": dc, "saved": saved, "continuation": repeat }));
    r.rolls.push(save);
    r.push_ruled(&[rule_ids::SAVING_THROW], "SpellSavingThrowResolved", payload, json!([target]));
    Ok(saved)
}

fn drop_weapon(r: &mut Resolve<'_>, target: &str, contact: Contact<'_>) -> Flow {
    let target_id = json!(target);
    let position = actor_point(&r.state, target).map(point_json);
    let item = if contact.loadout {
        // Наружу выходит только выпавшее оружие. Идентификаторы и происхождение
        // скрытого снаряжения в контейнер и события для группы не попадают.
        let quantity = js::safe_int(contact.item.get("quantity"), 1);
        let source = command_with(&r.command, "actor_id", target_id.clone());
        r.events.push(crate::combat::npc_items::npc_equipment_spent_event(&source, &json!({
            "reason": "heat-metal-drop", "item_instance_id": contact.item["item_instance_id"],
            "catalog_id": contact.catalog, "quantity_before": quantity, "quantity_after": quantity - 1
        })));
        if !js::is_true(contact.item.get("lootable")) {
            return Ok(());
        }
        sk_items::item_catalog::materialize_catalog_item(contact.catalog, Some(&json!({
            "id": format!("drop-{}", &contact.key[..24]), "equipped": false, "quantity": 1
        })))
    } else {
        contact.item.clone()
    };
    let info = ThrownWeaponInfo {
        command_id: r.command.get("command_id"), owner_id: Some(&target_id),
        item: Some(&item), position: position.as_ref(),
    };
    let drop = thrown_weapon_drop_draft(&r.state, info).map_err(|error| rule::<Interrupt>(error.message, "HEAT_METAL_DROP_FAILED"))?;
    let Some(mut drop) = drop else {
        return Err(rule("Не удалось положить предмет на землю", "HEAT_METAL_DROP_FAILED"));
    };
    if contact.loadout {
        // Снаряжение врага списано отдельным служебным событием.
        if let Some(payload) = drop["payload"].as_object_mut() {
            payload.shift_remove("thrown_weapon");
        }
    }
    let source = command_with(&command_with_rules(&r.command, &[rule_ids::CONDITIONS]), "visibility", drop["visibility"].clone());
    let mut event = event_from(&source, "LootContainerCreated", drop.get("payload").cloned(), drop.get("target_ids"));
    event["event_schema_version"] = drop["event_schema_version"].clone();
    r.events.push(event);
    Ok(())
}
