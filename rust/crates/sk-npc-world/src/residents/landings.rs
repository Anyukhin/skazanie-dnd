//! Именные посты площадок. Клетки взяты из проходов между декорациями.
//! На другой версии карты не применяем координаты прежней планировки.

use super::{Work, CLERK, COOK, FISHER, MAKER, PORTER, WATCH};
use serde_json::{json, Value};

pub(super) fn locals(location: &str, seed: &str) -> Vec<Value> {
    let at = |id: &str, name: &str, x: i64, y: i64, mobile: bool, work: Work| {
        let mut profile = work.profile(id, name, None);
        let tags = profile["tags"].as_array_mut().unwrap();
        tags.push(json!(format!("landing:{seed}")));
        tags.push(json!(format!("station:{x},{y}")));
        if !mobile {
            tags.push(json!("fixed-post"));
        }
        profile
    };
    match (location, seed) {
        ("astohan-stormberg", "astohan-landing:south-court:v1") => vec![
            at("port-tora", "Тора Норд", 3, 2, true, Work {
                role: "дозорная Южных ворот", biography: "Стоит у спуска в порт. По шагам узнаёт возчиков, даже когда улицу затянуло туманом.",
                goal: "Развести встречные повозки у ворот", ..WATCH
            }),
            at("port-lut", "Лут", 4, 3, true, Work {
                role: "возчик", biography: "Возит муку со склада во двор. Дорогу наверх меряет передышками старой кобылы.",
                goal: "Разгрузить муку, пока не пошёл дождь", ..PORTER
            }),
            at("port-kaja", "Кая Винт", 7, 9, true, Work {
                role: "приёмщица на причале", biography: "Когда-то считала бочки по зарубкам. Теперь ставит подпись за каждый принятый тюк.",
                goal: "Свести накладные с причала", ..CLERK
            }),
            at("port-nes", "Нес", 8, 10, true, Work {
                role: "портовый грузчик", biography: "Знает, где у причала скользко. Всегда берёт с собой горсть песка.",
                goal: "Поднять последние тюки до прилива", ..PORTER
            }),
        ],
        ("astohan-stormberg", "astohan-landing:seven-knots:v1") => vec![
            at("knots-elsa", "Эльза", 9, 1, true, Work {
                role: "хозяйка таверны", biography: "В «Семи узлах» у неё два ужина. Первый для тех, кто с моря. Второй для тех, кто их ждал.",
                goal: "Сберечь горячую похлёбку для почтовой лодки", ..COOK
            }),
            at("knots-tim", "Тим", 7, 1, true, Work {
                role: "разносчик", biography: "Носит сидр от стойки к столам. Эльза доверяет ему отложить хлеб припозднившимся гостям.",
                goal: "Разнести сидр, пока не осела пена", ..PORTER
            }),
            at("knots-bor", "Бор", 9, 8, false, Work {
                role: "матрос", activity: "idle", biography: "На вахте слышал три свистка. Поспорил с Леей на кружку сидра, что это не чайка.",
                goal: "Узнать, кто ещё слышал свист в тумане", ..FISHER
            }),
            at("knots-lea", "Лея", 9, 9, false, Work {
                role: "шкипер", biography: "Водит баркас через отмели даже в туман. Уговаривает команду взять на борт запасные фонари.",
                goal: "Собрать команду к выходу в море", ..WATCH
            }),
            at("knots-fin", "Финн", 5, 8, false, Work {
                role: "рыбак", biography: "По шипению пены слышит, где кончается отмель. В таверне сушит промокшую леску.",
                goal: "Подсказать Лее проход у кромки отмели", ..FISHER
            }),
            at("knots-ina", "Инга", 5, 7, false, Work {
                role: "парусный мастер", appearance: "female", biography: "Латает парус для почтарей. Всегда носит в кармане лоскут красного полотна.",
                goal: "Придумать, как сделать парус заметнее в тумане", ..MAKER
            }),
            at("knots-roy", "Рой", 4, 5, false, Work {
                role: "гонец", biography: "Бегает от пристани до таверны в ожидании почты. Собирает обрывки бечёвок с необычными узлами.",
                goal: "Согреться перед следующей пробежкой на пристань", ..PORTER
            }),
            at("knots-gerd", "Герд", 4, 4, false, Work {
                role: "смотритель маяка", appearance: "male", biography: "По вечерам объясняет молодым матросам, как отличить огонь маяка от корабельного фонаря.",
                goal: "Узнать, хорошо ли с моря видны проблески маяка", ..WATCH
            }),
        ],
        ("astohan-lomar-tower", "astohan-landing:lomar-gallery:v1") => vec![
            at("ring-venta", "Вента", 3, 7, true, Work {
                role: "переписчица", biography: "Снимает копии со звёздных карт. На полях каждой отмечает дату и погоду.",
                goal: "Сверить копию с оригиналом", ..CLERK
            }),
            at("ring-olm", "Ольм", 2, 6, true, Work {
                role: "переплётчик", biography: "Шьёт кожаные футляры для карт. Считает, что сырость опаснее огня.",
                goal: "Проверить шов на футляре Венты", ..MAKER
            }),
        ],
        ("astohan-lomar-tower", "astohan-landing:lomar-observatory:v1") => vec![
            at("dome-astri", "Астри", 6, 2, true, Work {
                role: "наблюдательница звёзд", biography: "Ведёт журнал обсерватории. Учится определять время по положению звёзд.",
                goal: "Сверить наблюдения с часами", ..CLERK
            }),
            at("dome-ten", "Тенн", 7, 3, true, Work {
                role: "мастер оптики", biography: "Ещё подмастерьем научился шлифовать линзы из речного стекла. Проверяет их при свете звёзд.",
                goal: "Убрать блики с новой линзы", ..MAKER
            }),
        ],
        _ => vec![],
    }
}
