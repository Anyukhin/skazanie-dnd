//! Встреча по месту сценария (план Асстохана, 5.4, находка П8).
//!
//! Новая ветка выбора состава перед прежней сборкой по теме
//! (`assemble_encounter_from_state`): если отряд в месте сценария, у карточки
//! которого есть таблица встреч для редакции кампании, и команда просит
//! встречу темы этой карточки, состав берётся из таблицы, а вариант и число
//! существ выбирают кости сервера. Иначе — прежняя сборка по теме, из ростера
//! которой убраны запрещённые сценарием типы существ
//! (`forbidden_creature_types`; вне кампании со сценарием и в логове список
//! пуст, и путь байт в байт прежний).
//!
//! Кости: проверка команды собирает встречу на минимальных костях (сухой
//! прогон: годится ли таблица, стоит ли расстановка), разбор `CreateEncounter`
//! — заново, костями разбора (бросок в стенограмме команды), и в журнал идёт
//! этот состав. Replay применяет событие и костей не бросает.

use serde_json::Value;
use sk_core::js;
use sk_encounters::encounter_assembler::place_table::{self, PlaceTable};
use sk_scenario::campaign_scenario::{scenario_forbidden_creature_types, scenario_place_encounter_table, PlaceEncounterTable};

use crate::pause::Halt;

/// Таблица места, которая отвечает этой команде: кампания со сценарием,
/// место с таблицей для редакции кампании, нет авторского NPC, тема команды —
/// тема карточки места (ведущий, выбравший другую тему, получает её).
pub fn place_table_for<'a>(state: &'a Value, command: &Value) -> Option<PlaceEncounterTable<'a>> {
    let authored = crate::core::coalesce(&[command.get("npc_id"), command.get("authored_npc_id")]);
    if !js::s(authored).trim().is_empty() {
        return None;
    }
    let ruleset = place_table::place_table_ruleset(state.get("ruleset_id"));
    let table = scenario_place_encounter_table(state, ruleset)?;
    (js::s(command.get("theme")) == table.theme).then_some(table)
}

/// Кости сухого прогона: каждый бросок — минимум (вариант — первый годный по
/// порядку таблицы, число — `min`).
fn minimum_dice() -> sk_dice::DiceService<sk_dice::FixedRng> {
    crate::dice_record::dry_run_dice().inner
}

/// Проверка каталога (`check-content` и старт сервера): каждое существо
/// таблиц мест есть в бестиарии своей редакции, его лист исполняется в бою,
/// опыт больше нуля, тип не запрещён сценарием (`forbidden_creature_types`).
/// Форму таблиц проверяет каталог сценариев.
pub fn check_place_encounter_tables() -> sk_core::content::ContentResult<()> {
    let file = sk_scenario::campaign_scenario::SCENARIO_CATALOG_FILE;
    for scenario in sk_scenario::campaign_scenario::list_campaign_scenarios() {
        let forbidden = sk_scenario::campaign_scenario::scenario_forbidden_creature_types_of(scenario);
        for card in scenario.get("locations").and_then(Value::as_array).into_iter().flatten() {
            let Some(Value::Object(table)) = card.get("encounter").and_then(|encounter| encounter.get("table")) else { continue };
            for (ruleset, variants) in table {
                let variants = variants.as_array().map(Vec::as_slice).unwrap_or(&[]);
                let record = format!("{}/{}", js::s(scenario.get("id")), js::s(card.get("location_id")));
                place_table::check_place_table(ruleset, variants, &forbidden).map_err(|message| sk_core::content::ContentError::at(file, &record, message))?;
            }
        }
    }
    Ok(())
}

/// Сборка встречи места из запроса сборщика (`request` — вход
/// `assemble_encounter`) или прежняя сборка по теме без запрещённых типов.
pub(crate) fn assemble_scene_request(state: &Value, command: &Value, request: &Value, dice: Option<&mut dyn sk_dice::Dice>, failure: fn(sk_encounters::encounter_assembler::AssembleFailure) -> Halt) -> Result<Value, Halt> {
    let forbidden = scenario_forbidden_creature_types(state);
    if let Some(table) = place_table_for(state, command) {
        // Встреча прихода (4.2): команда Режиссёра с меткой прихода берёт
        // обещанный текстом прихода вариант (у озера — змей), а не жребий.
        let place = PlaceTable { variants: table.variants, forbidden: &forbidden, arrival: js::is_true(command.get("scenario_arrival")) };
        let mut fallback = minimum_dice();
        let dice: &mut dyn sk_dice::Dice = match dice {
            Some(dice) => dice,
            None => &mut fallback,
        };
        if let Some(proposal) = place_table::assemble_place_encounter(Some(request), &place, dice).map_err(failure)? {
            return Ok(proposal);
        }
        // У озера в Асстохане на одного героя 7-го уровня можно поставить
        // до трёх врагов. Змей и чуули слишком дороги, а стая начинается с
        // четырёх гарпий. Только для этого места даём сборщику малую стаю.
        // Повторная сборка сохраняет бюджет, проверку ПО, расстановку и листы.
        if table.location_id == "astohan-mirror-lake" && state["ruleset_id"] == "dnd_5e_2014"
            && state["campaignConcept"]["arc"]["scenario_id"] == "astohan-dragon-hunt"
            && request["party"].as_array().is_some_and(|party| party.len() == 1)
        {
            if let Some(flock) = table.variants.iter().find(|variant| variant["id"] == "lake-harpies"
                && variant["creatures"].as_array().is_some_and(|list| list.len() == 1 && list[0]["id"] == "dnd_5e_2014:monster:harpy"))
            {
                let mut small = flock.clone();
                small["creatures"][0]["min"] = Value::from(1);
                let shore = PlaceTable { variants: std::slice::from_ref(&small), ..place };
                if let Some(proposal) = place_table::assemble_place_encounter(Some(request), &shore, dice).map_err(failure)? {
                    return Ok(proposal);
                }
            }
        }
    }
    place_table::assemble_encounter_excluding(Some(request), &forbidden).map_err(failure)
}
