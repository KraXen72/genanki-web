import { SCIENTIFIC, translate } from 'iuliia';

const STRESS_MARK = '́';

/** The sentence as it appears in ordinary Russian text, which has no stress marks. */
export function removeStress(text: string): string {
  return text.normalize('NFD').replaceAll(STRESS_MARK, '').normalize('NFC');
}

/**
 * Czech/Slovak-style scientific transliteration, keeping stress marks on the Latin vowels.
 * The scientific schema leaves ё untouched and writes х as x, so ё becomes jo and x becomes ch,
 * which read naturally to a Slovak speaker.
 */
export function transliterate(text: string): string {
  const latin = translate(text.normalize('NFC'), SCIENTIFIC);
  return latin
    .replaceAll('Ё', 'Jo')
    .replaceAll('ё', 'jo')
    .replaceAll('X', 'Ch')
    .replaceAll('x', 'ch')
    .normalize('NFC');
}
