import { useState } from 'react';
import { Cpu, FileSearch, FolderSearch, Play, Terminal, Wrench } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import { EXPERIMENTAL_WHISPER_FILTER_SCHEMA, WHISPER_MODEL_CATALOG } from '../../../schemas/studioSchemas';
import type { FfmpegJobRequest, FfmpegRecipeId, FfprobeResponse } from '../../../types/studio';
import { formatDurationSec, formatError } from '../../../utils/format';
import { FileBrowserModal } from '../../ui/FileBrowserModal';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

type UiRecipe = FfmpegRecipeId | 'custom';

const RECIPE_OPTIONS: Array<{ id: UiRecipe; label: string; hint: string }> = [
  { id: 'extract-audio-copy', label: 'Извлечь аудио (copy)', hint: '-vn -c:a copy' },
  { id: 'extract-mp3', label: 'Извлечь в MP3', hint: '-vn -c:a libmp3lame -q:a 2' },
  { id: 'whisper-wav', label: 'WAV 16 кГц моно (Whisper)', hint: '-ac 1 -ar 16000 pcm_s16le' },
  { id: 'clean-speech', label: 'Очистить речь (HP/LP/afftdn)', hint: 'highpass=100,lowpass=8000,afftdn' },
  { id: 'loudnorm', label: 'Выровнять громкость (loudnorm)', hint: 'loudnorm=I=-16:TP=-1.5:LRA=11' },
  { id: 'trim', label: 'Вырезать фрагмент (-ss / -to)', hint: 'Копирование или точный пересчёт' },
  { id: 'compress-h264', label: 'Сжать видео H.264', hint: 'libx264 CRF' },
  { id: 'compress-h265', label: 'Сжать видео H.265', hint: 'libx265 HEVC' },
  { id: 'scale-720p', label: 'Уменьшить до 720p', hint: 'scale=-2:720' },
  { id: 'mux-subtitles', label: 'Вшить дорожку субтитров', hint: 'MP4 mov_text / MKV' },
  { id: 'burn-subtitles', label: 'Прожечь субтитры в видео', hint: 'vf subtitles + force_style' },
  { id: 'concat', label: 'Склеить файлы (concat)', hint: 'Список путей, -c copy' },
  { id: 'segment', label: 'Нарезать на сегменты', hint: '-f segment -segment_time' },
  { id: 'replace-audio', label: 'Заменить аудиодорожку', hint: '0:v + 1:a -shortest' },
  { id: 'preview-frame', label: 'Сохранить кадр превью', hint: '-frames:v 1 .jpg' },
  { id: 'dshow-list', label: 'Список микрофонов (dshow)', hint: '-list_devices true -f dshow' },
  { id: 'dshow-record', label: 'Запись с микрофона (dshow)', hint: '-f dshow 16 кГц моно' },
  { id: 'af-whisper', label: 'Фильтр ffmpeg-whisper (эксперим.)', hint: 'use_gpu=false (только CPU)' },
  { id: 'custom', label: 'Произвольная команда (custom)', hint: 'Свои аргументы ffmpeg' },
];

export function FfmpegRecipesTab() {
  const { bridge } = useStudioBridge();
  const [recipe, setRecipe] = useState<UiRecipe>('clean-speech');
  const [inputPath, setInputPath] = useState('import/2026-11-26_12-29-27.mkv');
  const [secondaryPath, setSecondaryPath] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [audioTrack, setAudioTrack] = useState(0);
  const [startTime, setStartTime] = useState('00:01:30');
  const [endTime, setEndTime] = useState('00:02:45');
  const [exactCut, setExactCut] = useState(false);
  const [crf, setCrf] = useState(23);
  const [preset, setPreset] = useState('medium');
  const [segmentTime, setSegmentTime] = useState(600);
  const [subtitleLang, setSubtitleLang] = useState('rus');
  const [forceStyle, setForceStyle] = useState('FontSize=22');
  const [concatList, setConcatList] = useState('import/part1.mp4\nimport/part2.mp4');
  const [deviceName, setDeviceName] = useState('Микрофон (Realtek(R) Audio)');
  const [durationSec, setDurationSec] = useState(30);
  const [whisperModel, setWhisperModel] = useState('ggml-large-v3.bin');
  const [whisperLang, setWhisperLang] = useState('ru');
  const [whisperQueue, setWhisperQueue] = useState(30);
  const [whisperFormat, setWhisperFormat] = useState<'text' | 'srt' | 'json'>('srt');
  const [whisperMaxLen, setWhisperMaxLen] = useState(0);
  const [customArgsText, setCustomArgsText] = useState('-i import/video.mp4 -vf scale=-2:720 export/out.mp4');

  const [probe, setProbe] = useState<FfprobeResponse | null>(null);
  const [pickerTarget, setPickerTarget] = useState<'primary' | 'secondary' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleProbe = async () => {
    if (!inputPath.trim()) return;
    setErrorMsg(null);
    try {
      setProbe(await bridge.ffprobe(inputPath.trim()));
    } catch (err) {
      setErrorMsg(formatError(err));
    }
  };

  const handleRun = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (recipe === 'af-whisper') {
      const check = EXPERIMENTAL_WHISPER_FILTER_SCHEMA.safeParse({
        inputPath: inputPath.trim(),
        model: whisperModel,
        language: whisperLang,
        queue: whisperQueue,
        use_gpu: false,
        vad_model: 'ggml-silero-v6.2.0.bin',
        vad_threshold: 0.5,
        destination: outputPath.trim() || 'export/ffmpeg_whisper.srt',
        format: whisperFormat,
        max_len: whisperMaxLen,
      });
      if (!check.success) {
        setErrorMsg(check.error.issues[0]?.message ?? 'Ошибка параметров ffmpeg-whisper');
        return;
      }
    }

    const req: FfmpegJobRequest = {
      recipe: recipe as FfmpegRecipeId,
      inputPath: inputPath.trim() || undefined,
      secondaryInputPath: secondaryPath.trim() || undefined,
      outputPath: outputPath.trim() || undefined,
      customArgs: recipe === 'custom' ? customArgsText.trim().split(/\s+/).filter(Boolean) : undefined,
      params: {
        audioTrack,
        startTime,
        endTime,
        exactCut,
        crf,
        preset,
        segmentTime,
        subtitleLang,
        forceStyle,
        concatList,
        deviceName,
        durationSec,
        model: whisperModel,
        language: whisperLang,
        queue: whisperQueue,
        use_gpu: false,
        format: whisperFormat,
        max_len: whisperMaxLen,
      },
    };

    try {
      const job = await bridge.startFfmpeg(req);
      setStatusMsg(`Запущено: ${job.title}`);
    } catch (err) {
      setErrorMsg(formatError(err));
    }
  };

  const needsSecondary = recipe === 'mux-subtitles' || recipe === 'burn-subtitles' || recipe === 'replace-audio';

  return (
    <StudioPanel
      title={
        <span className="flex items-center gap-2">
          <Wrench className="h-4 w-4 text-[var(--studio-red-text)]" />
          Тулбокс FFmpeg-рецептов
        </span>
      }
      subtitle="Готовые рецепты конвертации, очистки речи, нарезки, субтитров и фильтра whisper"
    >
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Рецепт FFmpeg</span>
            <select
              aria-label="Рецепт FFmpeg"
              value={recipe}
              onChange={(e) => setRecipe(e.target.value as UiRecipe)}
              className="studio-input w-full px-3 py-2 text-xs"
            >
              {RECIPE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Выходной файл (необязательно)</span>
            <input
              type="text"
              aria-label="Выходной файл"
              value={outputPath}
              onChange={(e) => setOutputPath(e.target.value)}
              placeholder="Автоматически в export/"
              className="studio-input w-full px-3 py-2 font-mono text-xs"
            />
          </label>
        </div>

        {recipe !== 'dshow-list' && recipe !== 'dshow-record' && recipe !== 'concat' && recipe !== 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Входной файл"
              value={inputPath}
              onChange={(e) => setInputPath(e.target.value)}
              className="studio-input min-w-[220px] flex-1 px-3 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setPickerTarget('primary')}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <FolderSearch className="h-3.5 w-3.5" /> Обзор
            </button>
            <button
              type="button"
              onClick={() => void handleProbe()}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <FileSearch className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> ffprobe
            </button>
          </div>
        )}

        {probe && (
          <div className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-2 font-mono text-xs text-[var(--studio-stone)] tabular-nums">
            ffprobe: <span className="font-semibold text-[var(--studio-ink)]">{probe.formatName}</span> ·{' '}
            {formatDurationSec(probe.durationSec)} · аудиодорожек: {probe.audioTrackCount}
          </div>
        )}

        {needsSecondary && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Второй файл (субтитры или аудио)"
              value={secondaryPath}
              onChange={(e) => setSecondaryPath(e.target.value)}
              placeholder={recipe === 'replace-audio' ? 'import/voice.wav' : 'export/subtitles.srt'}
              className="studio-input min-w-[220px] flex-1 px-3 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setPickerTarget('secondary')}
              className="studio-btn-secondary px-3 py-1.5 text-xs"
            >
              <FolderSearch className="h-3.5 w-3.5" /> Второй файл
            </button>
          </div>
        )}

        {(recipe === 'extract-audio-copy' || recipe === 'extract-mp3' || recipe === 'whisper-wav' || recipe === 'clean-speech' || recipe === 'loudnorm') && (
          <label className="block max-w-xs text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Номер аудиодорожки (с 0)</span>
            <input
              type="number"
              min={0}
              value={audioTrack}
              onChange={(e) => setAudioTrack(Number(e.target.value))}
              className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
            />
          </label>
        )}

        {(recipe === 'trim' || recipe === 'preview-frame') && (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Начало (-ss)</span>
              <input
                type="text"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            {recipe === 'trim' && (
              <>
                <label className="block text-xs">
                  <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Конец (-to)</span>
                  <input
                    type="text"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="flex items-center gap-2 pt-5 text-xs text-[var(--studio-ink)]">
                  <input
                    type="checkbox"
                    checked={exactCut}
                    onChange={(e) => setExactCut(e.target.checked)}
                    className="accent-[var(--studio-red)]"
                  />
                  Точная резка (перекодирование)
                </label>
              </>
            )}
          </div>
        )}

        {(recipe === 'compress-h264' || recipe === 'compress-h265' || recipe === 'scale-720p') && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">CRF (качество 0..51)</span>
              <input
                type="number"
                min={0}
                max={51}
                value={crf}
                onChange={(e) => setCrf(Number(e.target.value))}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Пресет скорости</span>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {['ultrafast', 'veryfast', 'fast', 'medium', 'slow', 'slower'].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
        )}

        {recipe === 'mux-subtitles' && (
          <label className="block max-w-xs text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Язык дорожки субтитров</span>
            <input
              type="text"
              value={subtitleLang}
              onChange={(e) => setSubtitleLang(e.target.value)}
              className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
        )}

        {recipe === 'burn-subtitles' && (
          <label className="block max-w-md text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">force_style</span>
            <input
              type="text"
              value={forceStyle}
              onChange={(e) => setForceStyle(e.target.value)}
              className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
        )}

        {recipe === 'segment' && (
          <label className="block max-w-xs text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Длина сегмента (сек)</span>
            <input
              type="number"
              min={1}
              value={segmentTime}
              onChange={(e) => setSegmentTime(Number(e.target.value))}
              className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
            />
          </label>
        )}

        {recipe === 'concat' && (
          <label className="block text-xs">
            <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Файлы для склейки (по одному в строке)</span>
            <textarea
              rows={4}
              value={concatList}
              onChange={(e) => setConcatList(e.target.value)}
              className="studio-input w-full p-2.5 font-mono text-xs"
            />
          </label>
        )}

        {recipe === 'dshow-record' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Устройство dshow</span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Длительность записи (сек)</span>
              <input
                type="number"
                min={1}
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </label>
          </div>
        )}

        {recipe === 'af-whisper' && (
          <div className="space-y-3 rounded-[10px] border border-[var(--studio-red)]/35 bg-[var(--studio-surface-2)] p-3 shadow-[var(--studio-shadow-soft)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--studio-ink)]">
                <Cpu className="h-3.5 w-3.5 text-[var(--studio-red-text)]" /> Экспериментальный фильтр ffmpeg -af whisper=...
              </span>
              <StudioBadge tone="emerald">use_gpu=false (принудительно CPU)</StudioBadge>
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <select
                aria-label="Модель ffmpeg-whisper"
                value={whisperModel}
                onChange={(e) => setWhisperModel(e.target.value)}
                className="studio-input px-2 py-1.5 text-xs"
              >
                {WHISPER_MODEL_CATALOG.map((m) => (
                  <option key={m.filename} value={m.filename}>{m.filename}</option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Язык ffmpeg-whisper"
                value={whisperLang}
                onChange={(e) => setWhisperLang(e.target.value)}
                className="studio-input px-2 py-1.5 font-mono text-xs"
              />
              <input
                type="number"
                aria-label="Окно queue (сек)"
                min={1}
                max={120}
                value={whisperQueue}
                onChange={(e) => setWhisperQueue(Number(e.target.value))}
                className="studio-input px-2 py-1.5 font-mono text-xs tabular-nums"
              />
              <div className="flex gap-2">
                <select
                  aria-label="Формат ffmpeg-whisper"
                  value={whisperFormat}
                  onChange={(e) => setWhisperFormat(e.target.value as 'text' | 'srt' | 'json')}
                  className="studio-input flex-1 px-2 py-1.5 text-xs"
                >
                  <option value="srt">srt</option>
                  <option value="text">text</option>
                  <option value="json">json</option>
                </select>
                <input
                  type="number"
                  aria-label="max_len"
                  min={0}
                  value={whisperMaxLen}
                  onChange={(e) => setWhisperMaxLen(Number(e.target.value))}
                  className="studio-input w-16 px-2 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
            </div>
          </div>
        )}

        {recipe === 'custom' && (
          <label className="block text-xs">
            <span className="mb-1 flex items-center gap-1 font-mono text-[11px] text-[var(--studio-stone)]">
              <Terminal className="h-3.5 w-3.5" /> Аргументы ffmpeg
            </span>
            <input
              type="text"
              aria-label="Аргументы ffmpeg"
              value={customArgsText}
              onChange={(e) => setCustomArgsText(e.target.value)}
              className="studio-input w-full px-3 py-2 font-mono text-xs"
            />
          </label>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs">
            {errorMsg && <span role="alert" className="text-[var(--studio-err)]">{errorMsg}</span>}
            {statusMsg && <span className="font-medium text-[var(--studio-ok)]">{statusMsg}</span>}
          </div>
          <button
            type="button"
            onClick={() => void handleRun()}
            className="studio-btn-primary px-4 py-1.5 text-xs"
          >
            <Play className="h-3.5 w-3.5" /> Запустить FFmpeg
          </button>
        </div>
      </div>

      <FileBrowserModal
        open={pickerTarget !== null}
        multiSelect={false}
        onClose={() => setPickerTarget(null)}
        onConfirm={(paths) => {
          if (!paths[0]) return;
          if (pickerTarget === 'primary') setInputPath(paths[0]);
          else setSecondaryPath(paths[0]);
        }}
      />
    </StudioPanel>
  );
}
