/**
 * Russian words whose Slovak look-alikes mean something else, keyed by unstressed lemma.
 *
 * Each value lists lowercase Slovak stems. A Slovak meaning that starts with one of them is
 * probably the look-alike, not a translation: живот means "belly", not "život" (life).
 */
export const FALSE_FRIENDS: Record<string, string[]> = {
  живот: ['život'],
  стул: ['stôl'],
  красный: ['krásn'],
  пол: ['pol'],
  неделя: ['nedeľ'],
  позор: ['pozor'],
  урод: ['úrod'],
  лицо: ['líc'],
  вонь: ['vôň'],
  вонять: ['voňa'],
  родина: ['rodin'],
  отпуск: ['odpust'],
  сливки: ['slivk'],
  трус: ['trus'],
  заказ: ['zákaz'],
  урок: ['úrok'],
  гроб: ['hrob'],
  курить: ['kúri'],
  ласка: ['lásk'],
  запор: ['zápor'],
  магазин: ['magazín'],
};
