import type { InventoryItem } from './types'

// Авторские детали видимых моделей. Классы и способ ношения берём у экземпляра,
// не выводим их из названия, префикса идентификатора или текущего класса героя.
const focusAppearance: Record<string, string> = {
  'srd_5_2_1:arcane-focus-crystal': 'По бокам крупного голубого кристалла растут два мелких. У основания их стягивает латунное кольцо.',
  'srd_5_2_1:arcane-focus-orb': 'Гладкий голубой шар лежит в латунной оправе. Две дужки соединяют её с короткой рукоятью.',
  'srd_5_2_1:arcane-focus-rod': 'Тёмное дерево перехвачено латунными обручами. В навершие вставлен гранёный камень.',
  'srd_5_2_1:arcane-focus-staff': 'Длинный деревянный посох с тёмными металлическими наконечниками. Кожаные кольца отмечают место для руки.',
  'srd_5_2_1:arcane-focus-wand': 'К концу деревянная палочка сужается. Под светлым остриём виден голубой кристалл.',
  'srd_5_2_1:druidic-focus-mistletoe': 'На тонкой ветке попарно растут продолговатые зелёные листья. Между ними белеют ягоды омелы.',
  'srd_5_2_1:druidic-focus-totem': 'Из дерева вырезана голова оленя с тёмной мордой. Над ней расходятся светлые ветвистые рога.',
  'srd_5_2_1:druidic-focus-wooden-staff': 'Посох из цельного дерева. В местах хвата вокруг древка обёрнуты узкие кожаные полосы.',
  'srd_5_2_1:druidic-focus-yew-wand': 'Тонкая тисовая палочка с кожаной обмоткой. У верхнего края оправы поблёскивает голубой камень.',
  'srd_5_2_1:holy-symbol-amulet': 'На цепочке висит круглый амулет. На латунном диске светлыми лучами выложен знак солнца.',
  'srd_5_2_1:holy-symbol-emblem': 'На стальном диске с короткой рукоятью изображено солнце. По краю диска идёт латунный обод.',
  'srd_5_2_1:holy-symbol-reliquary': 'Под остроконечной крышкой хранится святыня. На тёмной дверце сияет голубой камень в окружении солнечных лучей.',
  'srd_5_2_1:bagpipes': 'Из меха волынки выходят три трубки разной длины. Сбоку виден светлый мундштук, снизу свисает трубка для мелодии.',
  'srd_5_2_1:drum': 'Светлые мембраны натянуты на деревянный барабан. Шнур зигзагом стягивает два тёмных обруча.',
  'srd_5_2_1:dulcimer': 'Поперёк широкой деки цимбал натянуты ряды струн. По ним ударяют маленькими палочками.',
  'srd_5_2_1:flute': 'На светлом дереве видны латунные кольца и ряд отверстий для пальцев. У края флейты вырезано овальное отверстие для губ.',
  'srd_5_2_1:lute': 'У лютни округлая спинка и короткий гриф с отогнутой назад головкой. Под струнами видна круглая розетка.',
  'srd_5_2_1:lyre': 'Две изогнутые стойки лиры соединены перекладиной. От неё к округлому корпусу веером расходятся струны.',
  'srd_5_2_1:horn': 'Латунная трубка рожка плавно изгибается и переходит в широкий раструб со светлой каймой. Рукоять обтянута кожей.',
  'srd_5_2_1:pan-flute': 'Две кожаные полосы скрепляют ряд трубок. У губ края трубок ровные, а внизу образуют лесенку.',
  'srd_5_2_1:shawm': 'На одном конце шалмея видны две тонкие пластинки трости, на другом раскрывается широкий деревянный раструб.',
  'srd_5_2_1:viol': 'По бокам корпуса виолы вырезаны глубокие выемки для смычка. На деке по обе стороны от струн темнеют изогнутые прорези.',
}

type ClassOption = { key: string; label: string }

export function itemCardText(item: InventoryItem, starter: string | undefined, classes: readonly ClassOption[]) {
  const saved = item.description?.trim()
  const catalog = item.capabilities?.catalog_description?.trim() || starter?.trim()
  const appearance = item.catalog_id && Object.hasOwn(focusAppearance, item.catalog_id) ? focusAppearance[item.catalog_id] : ''
  const labels = Array.isArray(item.spellcasting_focus)
    ? item.spellcasting_focus.map(key => classes.find(option => option.key === key)?.label.toLocaleLowerCase('ru'))
    : []
  const mode = item.focus_mode === 'held' ? 'в руке' : item.focus_mode === 'worn' ? 'на шее' : ''
  const showFocus = Boolean(appearance && catalog && mode && labels.length && labels.every(Boolean))
  const custom = saved && saved !== catalog ? saved : undefined
  const description = custom || (showFocus ? appearance : catalog) || 'Описание не указано.'
  const properties = item.properties?.trim()
  return {
    description,
    properties: properties && properties !== description && properties !== catalog ? properties : undefined,
    catalogDescription: custom ? catalog : undefined,
    focus: showFocus ? `Фокус ${mode} · ${labels.join(', ')}. Не заменяет расходуемые компоненты и компоненты с указанной ценой.` : undefined,
  }
}
