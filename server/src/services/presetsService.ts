import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PresetRecord } from '../types.js';

export const DEFAULT_PRESETS: PresetRecord[] = [
  {
    id: 'preset-transcribe-default',
    name: 'transcribe.cmd (По умолчанию)',
    description:
      'Автоопределение языка, полная модель large-v3, форматы txt и srt, VAD включён, без контекста (-mc 0).',
    builtIn: true,
    params: {
      language: 'auto',
      formats: ['txt', 'srt'],
      translate: false,
      model: 'ggml-large-v3.bin',
      threads: 0,
      noVad: false,
      useContext: false,
      recurse: false,
      force: false,
      keepWav: false,
      trackThem: 0,
      trackMe: 1,
      nameThem: 'Собеседник',
      nameMe: 'Я',
      leakThreshold: 0.8,
    },
    createdAt: '2026-12-03T00:00:00.000Z',
  },
  {
    id: 'preset-transcribe-ru-dialogue',
    name: 'transcribe-ru.cmd (Диалог RU)',
    description:
      'Русский язык для обычных записей и 2-дорожечных записей OBS (Собеседник + Я, глоссарий, защита от протечки 0.8).',
    builtIn: true,
    params: {
      language: 'ru',
      formats: ['txt', 'srt'],
      translate: false,
      model: 'ggml-large-v3.bin',
      threads: 0,
      noVad: false,
      useContext: false,
      recurse: false,
      force: false,
      keepWav: false,
      trackThem: 0,
      trackMe: 1,
      nameThem: 'Собеседник',
      nameMe: 'Я',
      leakThreshold: 0.8,
    },
    createdAt: '2026-12-03T00:00:00.000Z',
  },
  {
    id: 'preset-fast-q5',
    name: 'Быстрый q5_0',
    description:
      'Облегчённая модель ggml-large-v3-q5_0.bin (~2 ГБ ОЗУ) и жадное декодирование (-bs 1 -bo 1) для быстрого чернового разбора.',
    builtIn: true,
    params: {
      language: 'ru',
      formats: ['txt', 'srt'],
      translate: false,
      model: 'ggml-large-v3-q5_0.bin',
      threads: 0,
      noVad: false,
      useContext: false,
      recurse: false,
      force: false,
      keepWav: false,
      whisperArgs: '-bs 1 -bo 1',
      trackThem: 0,
      trackMe: 1,
      nameThem: 'Собеседник',
      nameMe: 'Я',
      leakThreshold: 0.8,
    },
    createdAt: '2026-12-03T00:00:00.000Z',
  },
  {
    id: 'preset-max-large-v3',
    name: 'Максимальный large-v3',
    description:
      'Эталонная модель ggml-large-v3.bin со всеми основными форматами вывода (txt, srt, vtt, json) и строгим VAD.',
    builtIn: true,
    params: {
      language: 'ru',
      formats: ['txt', 'srt', 'vtt', 'json'],
      translate: false,
      model: 'ggml-large-v3.bin',
      threads: 0,
      noVad: false,
      useContext: false,
      recurse: false,
      force: false,
      keepWav: false,
      whisperArgs: '-sns -vt 0.6',
      trackThem: 0,
      trackMe: 1,
      nameThem: 'Собеседник',
      nameMe: 'Я',
      leakThreshold: 0.8,
    },
    createdAt: '2026-12-03T00:00:00.000Z',
  },
];

export class PresetsService {
  constructor(private readonly presetsFile: string) {}

  private async ensureSeeded(): Promise<PresetRecord[]> {
    await fs.mkdir(path.dirname(this.presetsFile), { recursive: true });
    try {
      const raw = await fs.readFile(this.presetsFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as PresetRecord[];
      }
    } catch {
      // Seed below
    }
    await fs.writeFile(this.presetsFile, JSON.stringify(DEFAULT_PRESETS, null, 2), 'utf8');
    return [...DEFAULT_PRESETS];
  }

  public async list(): Promise<PresetRecord[]> {
    return this.ensureSeeded();
  }

  public async save(input: {
    id?: string;
    name: string;
    description?: string;
    params: Record<string, unknown>;
  }): Promise<PresetRecord> {
    const presets = await this.ensureSeeded();
    const id = input.id ?? `preset-${randomUUID().slice(0, 8)}`;
    const existingIdx = presets.findIndex((p) => p.id === id);

    const record: PresetRecord = {
      id,
      name: input.name,
      description: input.description,
      builtIn: existingIdx >= 0 ? presets[existingIdx].builtIn : false,
      params: input.params,
      createdAt:
        existingIdx >= 0 ? presets[existingIdx].createdAt : new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      presets[existingIdx] = record;
    } else {
      presets.push(record);
    }

    await fs.writeFile(this.presetsFile, JSON.stringify(presets, null, 2), 'utf8');
    return record;
  }

  public async remove(id: string): Promise<boolean> {
    const presets = await this.ensureSeeded();
    const filtered = presets.filter((p) => p.id !== id);
    if (filtered.length === presets.length) return false;
    await fs.writeFile(this.presetsFile, JSON.stringify(filtered, null, 2), 'utf8');
    return true;
  }
}
