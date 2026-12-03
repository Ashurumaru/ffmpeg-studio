import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BridgeProvider } from '../bridge/BridgeContext';
import { DemoFallbackBridge } from '../bridge/DemoFallbackBridge';
import { normalizeServerJob } from '../bridge/StudioBridge';
import {
  DEFAULT_TRANSCRIBE_CONFIG,
  EXPERIMENTAL_WHISPER_FILTER_SCHEMA,
  GLOSSARY_MAX_TOKENS,
  dialogueConfigSchema,
  estimateGlossaryPromptStats,
  glossarySchema,
} from '../schemas/studioSchemas';
import { DialogueStudioScreen } from '../components/screens/DialogueStudioScreen';
import { ToolboxEnvScreen } from '../components/screens/ToolboxEnvScreen';
import { ArtifactInspector } from '../components/screens/queue/ArtifactInspector';
import { App } from '../App';

function renderWithDemoBridge(ui: React.ReactElement) {
  const demo = new DemoFallbackBridge();
  return {
    demo,
    ...render(React.createElement(BridgeProvider, { initialBridge: demo, children: ui })),
  };
}

describe('studioSchemas', () => {
  it('отклоняет TrackThem === TrackMe и принимает разные дорожки', () => {
    const invalid = dialogueConfigSchema.safeParse({
      trackThem: 1,
      trackMe: 1,
      nameThem: 'Собеседник',
      nameMe: 'Я',
      leakThreshold: 0.8,
    });
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]?.message).toContain('TrackThem и TrackMe');

    const valid = dialogueConfigSchema.safeParse({
      trackThem: 0,
      trackMe: 1,
      nameThem: 'Лена',
      nameMe: 'Сергей',
      leakThreshold: 0.75,
    });
    expect(valid.success).toBe(true);
  });

  it('проверяет границы LeakThreshold (0..1)', () => {
    expect(
      dialogueConfigSchema.safeParse({
        trackThem: 0,
        trackMe: 1,
        nameThem: 'A',
        nameMe: 'B',
        leakThreshold: -0.01,
      }).success,
    ).toBe(false);

    expect(
      dialogueConfigSchema.safeParse({
        trackThem: 0,
        trackMe: 1,
        nameThem: 'A',
        nameMe: 'B',
        leakThreshold: 1.05,
      }).success,
    ).toBe(false);

    expect(
      dialogueConfigSchema.safeParse({
        trackThem: 0,
        trackMe: 1,
        nameThem: 'A',
        nameMe: 'B',
        leakThreshold: 0,
      }).success,
    ).toBe(true);

    expect(
      dialogueConfigSchema.safeParse({
        trackThem: 0,
        trackMe: 1,
        nameThem: 'A',
        nameMe: 'B',
        leakThreshold: 1,
      }).success,
    ).toBe(true);
  });

  it('считает токены глоссария без #-комментариев и предупреждает о лимите 224 токена', () => {
    const okStats = estimateGlossaryPromptStats('# комментарий\n\nруминация, привязанность');
    expect(okStats.activeLines).toEqual(['руминация, привязанность']);
    expect(okStats.overTokenLimit).toBe(false);

    const longCyrillic = 'а'.repeat(600);
    const overStats = estimateGlossaryPromptStats(`# comment\n${longCyrillic}`);
    expect(overStats.estimatedTokens).toBeGreaterThan(GLOSSARY_MAX_TOKENS);
    expect(overStats.overTokenLimit).toBe(true);

    const parsed = glossarySchema.safeParse(`# comment\n${longCyrillic}`);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toContain('224');
  });

  it('требует use_gpu=false для экспериментального фильтра ffmpeg-whisper', () => {
    const bad = EXPERIMENTAL_WHISPER_FILTER_SCHEMA.safeParse({
      inputPath: 'import/a.mp4',
      model: 'ggml-large-v3.bin',
      language: 'ru',
      queue: 30,
      use_gpu: true,
      vad_threshold: 0.5,
      destination: 'export/a.srt',
      format: 'srt',
      max_len: 0,
    });
    expect(bad.success).toBe(false);
  });
});

describe('DemoFallbackBridge & normalizeServerJob', () => {
  it('DemoFallbackBridge возвращает ffprobe для 2 дорожек, глоссарий, протечки и окружение', async () => {
    const bridge = new DemoFallbackBridge();
    const probeMkv = await bridge.ffprobe('import/2026-11-26_12-29-27.mkv');
    expect(probeMkv.audioTrackCount).toBe(2);

    const env = await bridge.checkEnv();
    expect(env.ok).toBe(true);
    expect(env.components.some((c) => c.id === 'whisper-cli' && c.ok)).toBe(true);

    const saved = await bridge.saveGlossary('# test\nтермин1, термин2');
    expect(saved.activeTermsCount).toBe(1);

    const inspected = await bridge.inspectDialogue({ leakThreshold: 0.8 });
    expect(inspected.pairs.length).toBeGreaterThan(0);
    expect(inspected.totalDropped).toBe(2);
    bridge.dispose();
  });

  it('normalizeServerJob нормализует kind, phase, logs и artifacts', () => {
    const job = normalizeServerJob({
      id: 'job-42',
      kind: 'dialogue',
      title: 'Диалог',
      status: 'running',
      progress: { phase: 'dedup_leaks', percent: 77, speed: 0.71, detectedLanguage: 'ru' },
      outputs: ['export/call.dialogue.txt', 'export/call.dialogue.srt', 'export/call.dialogue.log'],
      logs: [{ stream: 'stderr', text: 'line 1' }],
      params: { paths: ['import/call.mkv'], model: 'ggml-large-v3.bin' },
    });

    expect(job.id).toBe('job-42');
    expect(job.kind).toBe('dialogue');
    expect(job.isDialogue).toBe(true);
    expect(job.phase).toBe('dedup');
    expect(job.progress).toBe(77);
    expect(job.speedX).toBe(0.71);
    expect(job.artifacts.map((a) => a.kind)).toEqual(['dialogue-txt', 'dialogue-srt', 'dialogue-log']);
    expect(job.logs[0]?.level).toBe('stderr');
  });
});

describe('DialogueStudioScreen & ToolboxEnvScreen', () => {
  it('ArtifactInspector автоматически открывает первый текстовый файл из export/', async () => {
    const exportFile = {
      path: 'export/audio_2026-11-26_15-58-04.txt',
      relativePath: 'audio_2026-11-26_15-58-04.txt',
      name: 'audio_2026-11-26_15-58-04.txt',
      ext: '.txt',
      sizeBytes: 120,
      modifiedAt: '2026-11-26T15:58:04Z',
    };

    const { demo } = renderWithDemoBridge(
      React.createElement(ArtifactInspector, {
        selectedMediaPath: null,
        artifacts: [],
        exportFiles: [exportFile],
      }),
    );

    expect(await screen.findByText(/Демонстрационная расшифровка голосовой заметки/i)).toBeInTheDocument();
    demo.dispose();
  });

  it('DialogueStudioScreen детектирует 2 дорожки, валидирует TrackThem!=TrackMe и применяет конфиг', async () => {
    const onApply = vi.fn();
    const { demo } = renderWithDemoBridge(
      React.createElement(DialogueStudioScreen, {
        initialFilePath: 'import/2026-11-26_12-29-27.mkv',
        activeConfig: DEFAULT_TRANSCRIBE_CONFIG,
        onApplyDialogueConfig: onApply,
      }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Кандидат для диалога: 2 аудиодорожки/i)).toBeInTheDocument();
    });

    const trackMeInput = screen.getByLabelText('TrackMe');
    fireEvent.change(trackMeInput, { target: { value: '0' } });

    expect(await screen.findByText(/TrackThem и TrackMe не могут указывать/i)).toBeInTheDocument();
    const applyBtn = screen.getByRole('button', { name: /Применить параметры диалога/i });
    expect(applyBtn).toBeDisabled();

    fireEvent.change(trackMeInput, { target: { value: '1' } });
    await waitFor(() => expect(applyBtn).not.toBeDisabled());
    fireEvent.click(applyBtn);
    expect(onApply).toHaveBeenCalledWith(DEFAULT_TRANSCRIBE_CONFIG.dialogue);

    const droppedItems = await screen.findAllByText(/Выброшено: Я/i);
    expect(droppedItems.length).toBe(2);
    demo.dispose();
  });

  it('ToolboxEnvScreen переключает вкладки ffmpeg/env и отображает use_gpu=false и checkEnv', async () => {
    const { demo } = renderWithDemoBridge(
      React.createElement(ToolboxEnvScreen, { initialTab: 'ffmpeg' }),
    );

    const recipeSelect = screen.getByLabelText('Рецепт FFmpeg');
    fireEvent.change(recipeSelect, { target: { value: 'af-whisper' } });
    expect(screen.getByText(/use_gpu=false \(принудительно CPU\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Окружение и модели/i }));
    await waitFor(() => {
      expect(screen.getByText(/AMD Ryzen 5 5500U/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Запустить whisper-bench/i })).toBeInTheDocument();
    demo.dispose();
  });
});

describe('App & StudioShell integration', () => {
  it('переключает все 4 экрана и передаёт конфиг Whisper и файл диалога между экранами', async () => {
    const demo = new DemoFallbackBridge();
    render(React.createElement(App, { initialBridge: demo }));

    await waitFor(() => {
      expect(screen.getByText(/Очередь распознавания и пакетная обработка/i)).toBeInTheDocument();
    });

    // Переход на Whisper + VAD, смена модели и возврат на очередь по кнопке "Запустить с этим конфигом"
    fireEvent.click(screen.getByRole('button', { name: /Whisper \+ VAD/i }));
    expect(await screen.findByText(/Конфигурация Whisper и Silero VAD/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Large v3 Turbo Q8_0/i }));
    fireEvent.click(screen.getByRole('button', { name: /Запустить с этим конфигом/i }));

    await waitFor(() => {
      expect(screen.getByText(/Очередь распознавания и пакетная обработка/i)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/ggml-large-v3-turbo-q8_0\.bin/i).length).toBeGreaterThan(0);

    // Переход в Студию диалогов из инспектора очереди
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Студия диалогов/i }).length).toBeGreaterThan(1);
    });
    const dialogueBtns = screen.getAllByRole('button', { name: /Студия диалогов/i });
    fireEvent.click(dialogueBtns[dialogueBtns.length - 1]);

    await waitFor(() => {
      expect(screen.getByText(/Студия диалога \(2\+ звуковые дорожки OBS\)/i)).toBeInTheDocument();
    });

    // Переход в Тулбокс и окружение
    fireEvent.click(screen.getByRole('button', { name: /Тулбокс и окружение/i }));
    expect(await screen.findByRole('tab', { name: /Тулбокс FFmpeg-рецептов/i })).toBeInTheDocument();

    demo.dispose();
  });

  it('принимает host:theme и host:files через postMessage с разрешённого loopback-origin', async () => {
    const demo = new DemoFallbackBridge();
    render(React.createElement(App, { initialBridge: demo }));

    await waitFor(() => {
      expect(screen.getByText(/Очередь распознавания и пакетная обработка/i)).toBeInTheDocument();
    });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://127.0.0.1:4785',
          data: {
            channel: 'mosaic-ffmpeg-studio',
            type: 'host:theme',
            accent: 'blue',
            style: 'glass',
            primaryColor: '#2196f3',
          },
        }),
      );
    });

    expect(document.documentElement.dataset.mosaicAccent).toBe('blue');
    expect(document.documentElement.dataset.mosaicStyle).toBe('glass');

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://127.0.0.1:4785',
          data: {
            channel: 'mosaic-ffmpeg-studio',
            type: 'host:files',
            paths: ['C:\\Media\\dropped-call.mkv'],
          },
        }),
      );
    });

    const matched = await screen.findAllByText(/C:\\Media\\dropped-call\.mkv/);
    expect(matched.length).toBeGreaterThan(0);
    demo.dispose();
  });

  it('переключает тему Paper / Ink и сохраняет выбор в localStorage', async () => {
    window.localStorage.removeItem('ffmpeg-studio-theme');
    const demo = new DemoFallbackBridge();
    render(React.createElement(App, { initialBridge: demo }));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('paper');
    });

    const paperBtn = screen.getByRole('button', { name: 'Paper' });
    const inkBtn = screen.getByRole('button', { name: 'Ink' });
    expect(paperBtn).toHaveAttribute('aria-pressed', 'true');
    expect(inkBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(inkBtn);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('ink');
      expect(window.localStorage.getItem('ffmpeg-studio-theme')).toBe('ink');
    });
    expect(inkBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(paperBtn);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('paper');
      expect(window.localStorage.getItem('ffmpeg-studio-theme')).toBe('paper');
    });

    demo.dispose();
  });

  it('синхронизирует theme (paper | ink) из host:theme с documentElement и переключателем StudioShell', async () => {
    window.localStorage.removeItem('ffmpeg-studio-theme');
    const demo = new DemoFallbackBridge();
    render(React.createElement(App, { initialBridge: demo }));

    const paperBtn = await screen.findByRole('button', { name: 'Paper' });
    const inkBtn = screen.getByRole('button', { name: 'Ink' });
    expect(paperBtn).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://127.0.0.1:4785',
          data: {
            channel: 'mosaic-ffmpeg-studio',
            type: 'host:theme',
            theme: 'ink',
            primaryColor: '#c21725',
          },
        }),
      );
    });

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('ink');
      expect(inkBtn).toHaveAttribute('aria-pressed', 'true');
      expect(paperBtn).toHaveAttribute('aria-pressed', 'false');
    });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://127.0.0.1:4785',
          data: {
            channel: 'mosaic-ffmpeg-studio',
            type: 'host:theme',
            theme: 'paper',
          },
        }),
      );
    });

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('paper');
      expect(paperBtn).toHaveAttribute('aria-pressed', 'true');
      expect(inkBtn).toHaveAttribute('aria-pressed', 'false');
    });

    demo.dispose();
  });
});
