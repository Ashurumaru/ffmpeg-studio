import { describe, expect, it } from 'vitest';
import {
  buildDialogueOutputs,
  levenshteinSimilarity,
  mergeReplicas,
  parseDialogueLog,
  parseDialogueTxt,
  readWhisperSegmentsFromJson,
  removeLeaks,
} from '../src/utils/dialogue.js';

describe('dialogue pipeline and .dialogue.log inspector', () => {
  it('computes Levenshtein similarity matching TranscribeTextSimilarity.Ratio', () => {
    expect(levenshteinSimilarity('привет мир', 'привет мир')).toBe(1);
    expect(levenshteinSimilarity('', '')).toBe(1);
    expect(levenshteinSimilarity('здравствуйте меня слышно', 'здравствуйте меня слышно')).toBe(1);
    const sim = levenshteinSimilarity('здравствуйте меня слышно', 'здравствуйте меня слышна');
    expect(sim).toBeGreaterThan(0.9);
  });

  it('removes channel leaks preferring higher token probability (and them on tie)', () => {
    const themSegs = readWhisperSegmentsFromJson(
      {
        transcription: [
          {
            offsets: { from: 4070, to: 6130 },
            text: ' Здравствуйте! Меня слышно?',
            tokens: [
              { text: '[_BEG_]', p: 1.0 },
              { text: 'Здравствуйте', p: 0.88 },
            ],
          },
        ],
      },
      { role: 'them', name: 'Собеседник' },
    );

    const meSegs = readWhisperSegmentsFromJson(
      {
        transcription: [
          {
            offsets: { from: 4100, to: 6290 },
            text: ' Здравствуйте, меня слышно?',
            tokens: [{ text: 'Здравствуйте', p: 0.74 }],
          },
          {
            offsets: { from: 10000, to: 12000 },
            text: ' Слышно хорошо.',
            tokens: [{ text: 'Слышно', p: 0.91 }],
          },
        ],
      },
      { role: 'me', name: 'Я' },
    );

    const all = [...themSegs, ...meSegs];
    const out = buildDialogueOutputs(all, 0.8);

    expect(out.leaks).toHaveLength(1);
    expect(out.leaks[0].dropped.role).toBe('me');
    expect(out.leaks[0].kept.role).toBe('them');
    expect(out.kept).toHaveLength(2);
    expect(out.dialogueLog).toContain('Протечка каналов: выброшено фраз 1');
    expect(out.dialogueTxt).toContain('[00:00:04] Собеседник: Здравствуйте! Меня слышно?');
    expect(out.dialogueTxt).toContain('[00:00:10] Я: Слышно хорошо.');
  });

  it('merges consecutive segments from same speaker with gap < 1500ms', () => {
    const merged = mergeReplicas([
      { role: 'me', name: 'Я', start: 1000, end: 2000, text: 'Первая часть.' },
      { role: 'me', name: 'Я', start: 3000, end: 4000, text: 'Вторая часть.' },
      { role: 'me', name: 'Я', start: 6000, end: 7000, text: 'После паузы.' },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].text).toBe('Первая часть. Вторая часть.');
    expect(merged[1].text).toBe('После паузы.');
  });

  it('parses .dialogue.log (Russian comma decimals) and .dialogue.txt', () => {
    const logSample = `Протечка каналов: выброшено фраз 1, порог сходства 0.8

[00:00:04] сходство 0,91
  выброшено: Я, 00:00:04,100 --> 00:00:06,290, вероятность 0,74: Здравствуйте, меня слышно?
  оставлено: Собеседник, 00:00:04,070 --> 00:00:06,130, вероятность 0,88: Здравствуйте! Меня слышно?
`;
    const parsed = parseDialogueLog(logSample);
    expect(parsed.headerCount).toBe(1);
    expect(parsed.threshold).toBeCloseTo(0.8);
    expect(parsed.leaks).toHaveLength(1);
    expect(parsed.leaks[0]).toMatchObject({
      timestamp: '00:00:04',
      similarity: 0.91,
      dropped: {
        speaker: 'Я',
        probability: 0.74,
        text: 'Здравствуйте, меня слышно?',
      },
      kept: {
        speaker: 'Собеседник',
        probability: 0.88,
        text: 'Здравствуйте! Меня слышно?',
      },
    });

    const replicas = parseDialogueTxt(
      '[00:00:04] Собеседник: Привет.\n\n[00:00:10] Я: Привет!\n',
    );
    expect(replicas).toHaveLength(2);
    expect(replicas[0].speaker).toBe('Собеседник');
    expect(replicas[1].speaker).toBe('Я');
  });

  it('removeLeaks treats ё and е identically', () => {
    const leaks = removeLeaks(
      [
        {
          role: 'them',
          name: 'Собеседник',
          start: 0,
          end: 2000,
          text: 'Всё хорошо',
          norm: 'все хорошо',
          p: 0.9,
          dropped: false,
        },
        {
          role: 'me',
          name: 'Я',
          start: 100,
          end: 2100,
          text: 'Все хорошо',
          norm: 'все хорошо',
          p: 0.7,
          dropped: false,
        },
      ],
      0.8,
    );
    expect(leaks).toHaveLength(1);
  });
});
