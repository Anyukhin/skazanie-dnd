//! Публичные описания. Имена и портреты берём только из проверенной
//! редакции кампании, никогда из произвольного текста встречи или события.

use serde_json::Value;
use sk_core::game;
use sk_combat_content::combat_lab_monsters::dnd_2014_monster_image;

pub(super) const LIBRARY: &[&str] = &[
    "wolf", "dire-wolf", "giant-rat", "giant-spider", "brown-bear", "giant-boar", "lion",
    "owlbear", "skeleton", "zombie", "ghoul", "ogre", "hobgoblin", "kobold", "manticore", "wyvern",
];

fn identity(state: &Value, slug: &str) -> Option<(&'static str, Option<&'static str>)> {
    if game::uses_2014(state) {
        let id = format!("dnd_5e_2014:monster:{slug}");
        let records = sk_combat_base::dndsu_2014_content::default_dndsu_2014_content().ok()?;
        let species = records["monsters"].as_array()?.iter().find(|r| r["id"] == id)?;
        Some((species["name_ru"].as_str()?, dnd_2014_monster_image(&id)))
    } else {
        let (species, _) = sk_encounters::encounter_assembler::srd_scenario_monster(slug)?;
        Some((species["name"].as_str()?, species["image"].as_str().filter(|s| s.starts_with("/assets/enemies/") && s.ends_with(".png"))))
    }
}

pub(super) fn identify(state: &Value, enemy: &Value) -> Option<String> {
    if ["masked", "is_masked", "identity_masked", "identityMasked", "masked_identity", "disguised", "invisible"].iter().any(|key| enemy[*key] == true)
        || enemy["identified"] == false || enemy["identity_known"] == false
        || !matches!(enemy["visibility"].as_str(), None | Some("public" | "party")) { return None; }
    let prefix = if game::uses_2014(state) { "dnd_5e_2014:monster:" } else { "srd_5_2_1:" };
    let slug = enemy["stat_block_id"].as_str()?.strip_prefix(prefix)?;
    let (canonical, _) = identity(state, slug)?;
    // У обычной встречи возможен порядковый номер. Особое имя, облик или
    // псевдоним сюжетного лица не подтверждает, что герой узнал его вид.
    let name = enemy["name"].as_str()?;
    let suffix = name.strip_prefix(canonical)?;
    (suffix.is_empty() || suffix.strip_prefix(' ').is_some_and(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()))).then(|| slug.to_owned())
}

pub(super) fn page(state: &Value, slug: &str) -> Option<(&'static str, Option<&'static str>, &'static str)> {
    let (name, image) = identity(state, slug)?;
    let habits = match slug {
        "wolf" => "Стая идёт след в след. Пока один волк держится на виду, другие обходят добычу по краю леса.",
        "dire-wolf" => "Крупнее лесного волка. На привале стаи примятая трава ложится широкими кругами.",
        "giant-rat" => "По ночам выходит за кормом. К логову ведут тёмные полосы на камне у самого пола.",
        "giant-spider" => "Между ветвями тянет сторожевые нити. На рассвете росинки выдают их раньше, чем паутину.",
        "brown-bear" => "Длинными когтями вскрывает трухлявые пни. Медведица держится поблизости от детёнышей.",
        "giant-boar" => "Роет землю в поисках кореньев. Разогнавшись, прокладывает в кустах широкую просеку.",
        "lion" => "Выслеживает добычу в высокой траве. В зной отдыхает в тени, на охоту выходит в сумерках.",
        "owlbear" => "Легко узнать по птичьему клюву и тяжёлым медвежьим лапам. Ревниво охраняет гнездо.",
        "skeleton" => "Без устали повторяет порученную работу. Порой один и тот же дозор проходит по пустой стене годами.",
        "zombie" => "Волочит ноги и поворачивается всем телом. За первым шаркающим шагом часто слышны другие.",
        "ghoul" => "Собирается с сородичами там, где пахнет падалью. С наступлением темноты пускается на поиски свежей добычи.",
        "ogre" => "Оставляет глубокие следы босых ног. Кормится впрок и таскает с собой мешок разномастной добычи.",
        "hobgoblin" => "В походе соблюдает строй. Дозоры сменяются по знаку старшего и редко бросают свой пост.",
        "kobold" => "Обживает тесные ходы целыми общинами. Даже на узкой тропке оставляет место для обхода своих ловушек.",
        "manticore" => "Сторожит охотничьи угодья с высоты. Под любимым насестом часто валяются сброшенные хвостовые шипы.",
        "wyvern" => "Летает на кожистых крыльях, в полёте подбирает лапы. Тяжёлый хвост загибается над спиной.",
        "chuul" => "У воды может долго сидеть без движения. На мокром песке остаются парные борозды от клешней.",
        "gnoll" | "gnoll-warrior" => "На марше перекликается с сородичами отрывистым хохотом. Охотники держатся группой.",
        "goblin" | "goblin-minion" | "goblin-warrior" => "Старается держать рядом укрытие. Часто устраивает дозор в зарослях на обочине.",
        "harpy" => "Вьёт гнездо на высоте, откуда далеко разносится пение.",
        "troll" => "Длинные руки свисают почти до земли. Походка кажется нескладной, пока тролль не пустится бегом.",
        "basilisk" => "Ходит низко припав к земле. У старых нор попадаются удивительно точные каменные изваяния зверей.",
        "mimic" => "Подолгу сохраняет облик предмета обстановки. На поверхности трудно различить стыки и петли.",
        "gelatinous-cube" | "ochre-jelly" | "black-pudding" => "Медленно скользит вдоль сырых стен, подбирая остатки пищи и мелкую живность.",
        "ghast" | "wight" | "mummy" | "ogre-zombie" | "minotaur-skeleton" => "Не нуждается в ночлеге. Среди развалин следы этой нежити тянутся мимо давно остывших костров.",
        "banshee" | "ghost" | "specter" => "Очертания то проступают, то тают. На мягкой земле за призраком не остаётся следов.",
        "fire-elemental" | "water-elemental" | "air-elemental" | "earth-elemental" => "Тело состоит из самой стихии. Его очертания меняются с каждым движением.",
        "animated-armor" | "helmed-horror" | "flesh-golem" => "Охраняет порученное место и может часами стоять без единого движения.",
        "minotaur" | "minotaur-of-baphomet" | "gorgon" => "Перед разбегом опускает голову. На деревьях остаются глубокие зарубки от рогов.",
        "giant-wolf-spider" | "spider" => "По колебаниям нитей и листьев замечает шевеление поблизости.",
        "scorpion" | "giant-scorpion" => "Прячется под камнями. При угрозе поднимает над спиной изогнутый хвост.",
        "hell-hound" | "hyena" | "jackal" => "Вынюхивает добычу на ходу, часто останавливается и прислушивается к сородичам.",
        "mammoth" | "giant-elk" => "Прокладывает широкие тропы к водопою. Молодняк держится в середине стада.",
        "cyclops" | "ettin" | "hill-giant" => "В поисках пищи обходит обширные угодья. Дорогу к стоянке выдают обломанные верхушки деревьев.",
        "giant-crocodile" | "hippopotamus" => "Долго держится под водой, выставляя наружу лишь глаза и ноздри.",
        "imp" | "barbed-devil" | "lemure" => "В присутствии старшего дьявола ведёт себя заметно тише и ждёт приказа.",
        "young-red-dragon" | "red-dragon-wyrmling" | "young-white-dragon" | "young-brass-dragon" => "Облетает границы своих владений. На каменных уступах остаются царапины от когтей.",
        "bandit" | "pirate" | "bandit-captain" | "tough" | "tough-boss" => "Присматривается к поклаже путников и старается отрезать им дорогу назад.",
        "guard" | "guard-captain" | "veteran" | "warrior-veteran" | "knight" => "Привычно оглядывает проходы и следит, чтобы соседи по строю оставались на виду.",
        _ => "В библиотечной выписке нет описания повадок. Здесь можно сохранить собственные наблюдения.",
    };
    Some((name, image, habits))
}

pub(super) fn action(id: &str) -> Option<&'static str> {
    Some(match id {
        "pincer" => "Пытается схватить клешнёй.",
        "tentacles" => "Тянется к схваченной жертве щупальцами.",
        "tentacle" => "Бьёт щупальцем.",
        "bite" => "Бросается на противника и пытается укусить.",
        "claws" | "claw" | "talons" => "Полосует когтями.",
        "web" => "Бросает паутину.",
        "fire-breath" => "Выдыхает пламя.",
        "cold-breath" => "Выдыхает ледяной туман.",
        "rock" => "Метает камни.",
        "tail-spike" => "Выпускает хвостовые шипы.",
        "gore" | "horns" | "tusk" => "С разбега пытается поддеть жертву.",
        "stinger" | "sting" => "Пускает в ход жало.",
        "beak" => "Бьёт клювом.",
        "slam" | "fist" => "Наносит тяжёлый удар.",
        "shortbow" | "longbow" | "light-crossbow" | "heavy-crossbow" | "hand-crossbow" => "Стреляет издалека.",
        "javelin" | "sling" => "Метает снаряды издали.",
        "dagger" | "scimitar" | "longsword" | "shortsword" => "В ближнем бою пускает в ход клинок.",
        "greatclub" | "club" | "morningstar" => "Размахивает тяжёлым оружием.",
        "spear" => "Орудует копьём.",
        "battleaxe" | "greataxe" => "Рубит топором.",
        _ => return None,
    })
}

pub(super) fn immunity(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "fire" => "Огонь при попадании не оставил ожогов.",
        "cold" => "Мороз при попадании не причинил вреда.",
        "poison" => "Яд при попадании не подействовал.",
        "lightning" => "Удар молнии не оставил следа.",
        "acid" => "Кислота при попадании не оставила следа.",
        "necrotic" => "Некротический урон при попадании не подействовал.",
        _ => return None,
    })
}
