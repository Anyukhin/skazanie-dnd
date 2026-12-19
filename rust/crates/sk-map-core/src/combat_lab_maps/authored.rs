//! Планы читаются с севера на юг. В клетке препятствия стоит его видимая
//! модель, а движение и обзор определяются слоем проходимости и рёбрами.

use super::{tm, ArenaSpec, CellPatch, EdgePatch, MapResult, TacticalMap};
use serde_json::json;

pub(super) static ARENAS: [ArenaSpec; 4] = [
    ArenaSpec {
        id: "salt-wharf",
        name: "Соляная пристань",
        description: "Через гавань ведут два настила. По широкому пройдёт даже громадный противник. Узкий выводит в тыл за штабелями груза.",
        width: 20,
        height: 13,
        material: "stone",
        theme: "harbor",
        build: |map, _, _| {
            map.surroundings = tm::normalize_map_surroundings(Some(&json!({"biome":"sea", "sides":{"w":"meadow","e":"meadow"}})));
            plan(map, &[
                "CCb..w~~~~~~~~w...bC",
                "b...LwwwwwwwwwwL..CC",
                "..rr.wwwwwwwwww..r..",
                "...C.w~~~~~~~~w.b...",
                "...b.Lw~~~~~~wwL....",
                "......wwwwwwww......",
                "....wwwwwwwwwwww....",
                "....wwwwwwwwwwww....",
                ".....wwwwwwwwww.....",
                ".r..bbLww~~wwL.CC.r.",
                "...wCCwww~~www.b....",
                ".L.wwww~~~~~~~~w..b.",
                "wwww~~~~~~~~~~~~wwww",
            ])?;
            tm::add_prop(map, &json!({"id":"wharf-cargo","assetId":"crate","state":"suspended","x":3.5,"y":6.5,
                "footprint":[{"x":3,"y":6}],"destructible":true,"hp":4}))?;
            tm::add_prop(map, &json!({"id":"wharf-deck","assetId":"woodpile","state":"bridge-deck","x":7.5,"y":2.,
                "footprint":[{"x":7,"y":1},{"x":7,"y":2}],"destructible":true,"hp":12}))?;
            Ok(())
        },
        party: &[(2,6),(2,8),(1,4),(1,7),(0,5),(0,8)],
        enemies: &[(16,4),(17,8),(18,2),(15,6),(18,6),(16,8),(19,7),(17,3),(18,10),(19,4),(16,5),(18,8)],
        neutral: &[],
        recommended: &["humanoid","giant","beast"],
    },
    ArenaSpec {
        id: "sunken-cloister",
        name: "Затонувшая обитель",
        description: "Вода затопила клуатр. Две галереи огибают чашу, по отмели между статуями можно срезать путь ценой двойного движения.",
        width: 18,
        height: 16,
        material: "stone",
        theme: "temple",
        build: |map, _, _| {
            map.surroundings = tm::normalize_map_surroundings(Some(&json!({"biome":"mountain"})));
            plan(map, &[
                "##r....F.A.F...r##",
                "#.r.P..mmmm....r.#",
                "...r....mm....r...",
                "..P..P..mm......P.",
                ".....r..mm..r.....",
                "..r...S~~~~S...r..",
                "..P...~~~~~~....P.",
                ".....rssssss......",
                "......ssssssr.....",
                "..P...~~~~~~....P.",
                "..r...S~~~~S...r..",
                ".....r..mm..r.....",
                "..P..P..mm......P.",
                "...r....mm....r...",
                "#...P..mmmm......#",
                "##....F....F....##",
            ])
        },
        party: &[(8,13),(10,13),(6,13),(9,14),(7,14),(11,14)],
        enemies: &[(7,1),(3,2),(14,2),(8,3),(10,2),(5,1),(12,1),(9,1),(6,2),(11,3),(1,3),(15,3)],
        neutral: &[],
        recommended: &["undead","fiend","celestial"],
    },
    ArenaSpec {
        id: "alder-ford",
        name: "Ольховый брод",
        description: "Ручей петляет между рощами. Верхний мост сухой, но узкий. Внизу отряд может перейти вброд под прикрытием валунов.",
        width: 22,
        height: 14,
        material: "grass",
        theme: "forest",
        build: |map, _, _| plan(map, &[
            "Tto.f...t~~~u..T...toT",
            "ot...o..u~~~..f..t..fo",
            ".f..B..dwwwwdd...B..u.",
            "...uddddwwww.ddd....t.",
            ".ddd..T...~~~..dddu...",
            "dd..otu.B..~~~.f.dddd.",
            "....fu..g...~~~o..T.dd",
            ".....g...gggsssg....d.",
            "..dddggdddggsssgddddd.",
            "ddd..dd..ddsssgdd...dd",
            "....g...dgsssgg.....d.",
            "...u..B.gsssg..B..u...",
            "o..t...g~~~.u..t..o..f",
            "T.f..ot~~~..ot...f..tT",
        ]),
        party: &[(2,8),(2,5),(3,10),(1,7),(1,4),(0,9)],
        enemies: &[(18,7),(16,4),(19,5),(16,8),(20,9),(17,10),(20,4),(16,6),(19,8),(18,10),(21,6),(17,7)],
        neutral: &[],
        recommended: &["beast","fey","monstrosity"],
    },
    ArenaSpec {
        id: "guild-vault",
        name: "Хранилище гильдии",
        description: "Боковые кладовые разделены простенками. Шкафы закрывают обзор, низкие сундуки дают укрытие. Между ними проходит широкий парадный коридор.",
        width: 16,
        height: 12,
        material: "wood",
        theme: "interior",
        build: |map, _, _| {
            tm::add_zone(map, &json!({"id":"vault","kind":"interior","wall":"brick","material":"wood"}))?;
            plan(map, &[
                "HHC..F.HH.F..CHH",
                "b...rw....wr...b",
                "...#..cc..#..r..",
                "..##..mm..##..Cc",
                "....P.mm.P......",
                "wwwwwwmmwwwwwwww",
                "mmmmmmmmmmmmmmmm",
                "mmmmmmmmmmmmmmmm",
                "wwwwwwmmwwwwwwww",
                ".b..c.mm.c..b...",
                ".CC.#r..r#...HH.",
                "HC..#F..F#..cCHH",
            ])
        },
        party: &[(2,6),(2,4),(1,8),(0,5),(2,7),(0,7)],
        enemies: &[(12,5),(13,2),(11,7),(14,6),(12,4),(15,7),(14,8),(10,6),(14,4),(12,7),(11,5),(13,8)],
        neutral: &[],
        recommended: &["humanoid","construct","fiend"],
    },
];

fn plan(map: &mut TacticalMap, rows: &[&str]) -> MapResult<()> {
    if rows.len() as i64 != map.height || rows.iter().any(|row| row.len() as i64 != map.width) {
        return Err(tm::TacticalMapError::new(
            "Размер плана не совпадает с ареной",
            "INVALID_ARENA_SIZE",
        ));
    }
    let vault = map.theme == "interior";
    for (row, line) in rows.iter().enumerate() {
        for (col, mark) in line.chars().enumerate() {
            let (x, y) = (col as i64, row as i64);
            let mut patch = CellPatch {
                zone: vault.then_some("vault"),
                ..CellPatch::default()
            };
            match mark {
                '.' => {}
                'w' => patch.material = Some("wood"),
                'm' => patch.material = Some("marble"),
                'd' => patch.material = Some("earth"),
                '~' => {
                    patch.surface = Some("water");
                    patch.passable = Some(false);
                }
                'r' | 'g' | 's' => {
                    patch.move_cost = Some(2.);
                    patch.surface = Some(match mark {
                        'r' => "rubble",
                        'g' => "mud",
                        _ => "water",
                    });
                }
                '#' => patch.passable = Some(false),
                _ => {
                    let (asset, scale, cover) = match mark {
                        'b' => ("barrel_stack", 0.94, "half"),
                        'C' => ("crate_stack", 1.0, "three_quarters"),
                        'c' => ("chest", 0.95, "half"),
                        'L' => ("lamp_post", 0.87, "half"),
                        'P' => ("pillar", 1., "three_quarters"),
                        'S' => ("statue", 1., "three_quarters"),
                        'F' => ("brazier", 0.93, "half"),
                        'A' => ("altar", 0.93, "half"),
                        'H' => ("bookshelf", 0.91, "three_quarters"),
                        'B' => ("boulder", 1., "half"),
                        'T' => ("tree_pine", 0.92, "three_quarters"),
                        'o' => ("tree_birch", 0.80, "three_quarters"),
                        't' => ("tree_oak", 0.83, "three_quarters"),
                        'u' => ("bush", 0.94, "half"),
                        'f' => ("flowers", 0.76, "none"),
                        _ => {
                            return Err(tm::TacticalMapError::new(
                                format!("Неизвестный знак плана {mark}"),
                                "INVALID_ARENA_TILE",
                            ))
                        }
                    };
                    let rotation = if matches!(mark, 't' | 'o' | 'T' | 'B' | 'u' | 'f' | 'b') {
                        (x * 37 + y * 83) % 360
                    } else {
                        0
                    };
                    patch.passable = Some(cover == "none");
                    // Коллизия уже в слое клеток. Не ставим второй footprint
                    // поверх закрытой клетки, якорь модели — её центр.
                    tm::add_prop(
                        map,
                        &json!({
                            "id":format!("arena-{x}-{y}"), "assetId":asset,
                            "x": x as f64 + 0.5, "y": y as f64 + 0.5,
                            "rotation":rotation, "scale":scale, "blocksMove":cover != "none",
                            "blocksSight":cover == "three_quarters", "cover":cover,
                        }),
                    )?;
                }
            }
            tm::set_cell(map, x, y, &patch)?;
        }
    }
    Ok(())
}

/// Глубокая вода запрещает шаг, но оставляет линию выстрела открытой.
/// Ограждение у низкого предмета даёт половинное укрытие без глухой стены.
pub(super) fn cover_edges(map: &mut TacticalMap) -> MapResult<()> {
    let solid: Vec<_> = tm::cells(map)
        .filter(|cell| !cell.passable && cell.surface != "water")
        .map(|cell| (cell.x, cell.y))
        .collect();
    for (x, y) in solid {
        let prop = map
            .props
            .iter()
            .find(|p| p.x.floor() as i64 == x && p.y.floor() as i64 == y);
        let opaque = prop.is_none_or(|p| p.blocks_sight);
        let edge = EdgePatch {
            kind: Some(if opaque { "wall" } else { "rail" }),
            blocks_move: Some(true),
            blocks_sight: Some(opaque),
            cover: Some(prop.map_or("three_quarters", |p| p.cover.as_str())),
            door_id: None,
        };
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if tm::cell_passable(map, x + dx, y + dy) {
                tm::set_edge(map, x, y, x + dx, y + dy, &edge)?;
            }
        }
    }
    Ok(())
}
