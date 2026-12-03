import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, Download, FolderSearch, Play, RefreshCw } from 'lucide-react';
import { useStudioBridge } from '../../../bridge/BridgeContext';
import { WHISPER_MODEL_CATALOG } from '../../../schemas/studioSchemas';
import type { EnvCheckResponse, EnvSetupRequest, WhisperUtilCommand } from '../../../types/studio';
import { formatBytes, formatError } from '../../../utils/format';
import { FileBrowserModal } from '../../ui/FileBrowserModal';
import { StudioBadge, StudioPanel } from '../../ui/StudioPrimitives';

export function EnvModelsTab() {
  const { bridge } = useStudioBridge();
  const [env, setEnv] = useState<EnvCheckResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [jobMsg, setJobMsg] = useState<string | null>(null);

  const [setup, setSetup] = useState<EnvSetupRequest>({
    whisperVariant: 'blas',
    whisperRelease: 'latest',
    ffmpegBuild: 'full',
    model: 'ggml-large-v3.bin',
    vadModel: 'ggml-silero-v6.2.0.bin',
    skipFFmpeg: false,
    skipWhisper: false,
    skipModels: false,
    force: false,
  });

  const [util, setUtil] = useState<WhisperUtilCommand>('whisper-bench');
  const [utilModel, setUtilModel] = useState('ggml-large-v3.bin');
  const [outputModel, setOutputModel] = useState('ggml-large-v3-q8_0.bin');
  const [quantType, setQuantType] = useState<'q8_0' | 'q5_0' | 'q5_1' | 'q4_0' | 'q4_1'>('q8_0');
  const [vadInputPath, setVadInputPath] = useState('import/audio_2026-11-26_15-58-04.ogg');
  const [threads, setThreads] = useState(12);
  const [pickerOpen, setPickerOpen] = useState(false);

  const refreshEnv = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      setEnv(await bridge.checkEnv());
    } catch (err) {
      setErrorMsg(formatError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshEnv();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const handleStartSetup = async () => {
    setErrorMsg(null);
    setJobMsg(null);
    try {
      const job = await bridge.startEnvSetup(setup);
      setJobMsg(`Запущена установка/проверка SHA256: ${job.title}`);
    } catch (err) {
      setErrorMsg(formatError(err));
    }
  };

  const handleRunUtil = async () => {
    setErrorMsg(null);
    setJobMsg(null);
    try {
      const job = await bridge.startWhisperUtil({
        util,
        model: utilModel,
        outputModel: util === 'whisper-quantize' ? outputModel : undefined,
        quantType: util === 'whisper-quantize' ? quantType : undefined,
        inputPath: util === 'whisper-vad-speech-segments' ? vadInputPath : undefined,
        vadModel: util === 'whisper-vad-speech-segments' ? 'ggml-silero-v6.2.0.bin' : undefined,
        threads,
      });
      setJobMsg(`Запущена утилита: ${job.title}`);
    } catch (err) {
      setErrorMsg(formatError(err));
    }
  };

  const vcMissing = env ? !env.vcRedistOk || env.components.some((c) => c.vcRedistMissing) : false;

  return (
    <div className="space-y-4">
      <StudioPanel
        title={
          <span className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--studio-red-text)]" />
            Диагностика окружения (check.ps1)
          </span>
        }
        subtitle={env?.rootDir || 'Проверка CPU, ffmpeg, фильтра whisper, ffprobe, whisper-cli и моделей'}
        actions={
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshEnv()}
            className="studio-btn-secondary px-3 py-1 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Обновить
          </button>
        }
      >
        <div className="space-y-3">
          {errorMsg && (
            <div role="alert" className="rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-2.5 text-xs text-[var(--studio-err)]">
              {errorMsg}
            </div>
          )}

          {vcMissing && (
            <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[var(--studio-err-line)] bg-[var(--studio-err-bg)] p-3 text-xs text-[var(--studio-err)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Отсутствует VC++ Redistributable 2015–2022 (x64) (ошибка VCRUNTIME140.dll / -1073741515). Установите пакет Microsoft x64.
              </span>
            </div>
          )}

          {env && (
            <>
              <div className="grid divide-y divide-[var(--studio-line)] overflow-hidden rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] text-xs sm:grid-cols-12 sm:divide-x sm:divide-y-0">
                <div className="px-3 py-2 sm:col-span-6">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--studio-stone)]">CPU</div>
                  <div className="mt-0.5 font-mono font-medium text-[var(--studio-ink)]">
                    {env.cpu.name} ({env.cpu.cores} ядер / {env.cpu.logicalProcessors} потоков)
                  </div>
                </div>
                <div className="px-3 py-2 sm:col-span-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--studio-stone)]">VC++ Redist</div>
                  <div className={`mt-0.5 font-mono font-semibold ${env.vcRedistOk ? 'text-[var(--studio-ok)]' : 'text-[var(--studio-err)]'}`}>
                    {env.vcRedistOk ? 'OK' : 'Требуется установка'}
                  </div>
                </div>
                <div className="px-3 py-2 sm:col-span-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--studio-stone)]">Проблем</div>
                  <div className={`mt-0.5 font-mono font-semibold tabular-nums ${env.problems === 0 ? 'text-[var(--studio-ok)]' : 'text-[var(--studio-warn)]'}`}>
                    {env.problems}
                  </div>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {env.components.map((comp) => (
                  <div key={comp.id} className="rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] p-3 text-xs">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--studio-ink)]">{comp.name}</span>
                      <StudioBadge tone={comp.ok ? 'emerald' : comp.optional ? 'amber' : 'rose'}>
                        {comp.ok ? 'OK' : comp.optional ? 'Нет (опц.)' : 'Ошибка'}
                      </StudioBadge>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--studio-stone)]">{comp.detail}</p>
                    {comp.backends && comp.backends.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {comp.backends.map((b) => (
                          <span
                            key={b}
                            className="rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--studio-ink)]"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <h3 className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-stone)]">
                  Установленные модели
                </h3>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {env.models.map((m) => (
                    <div
                      key={m.name}
                      className="flex items-center justify-between rounded-[10px] border border-[var(--studio-line)] bg-[var(--studio-surface-2)] px-3 py-2 text-xs"
                    >
                      <div>
                        <div className="font-mono font-medium text-[var(--studio-ink)]">{m.name}</div>
                        <div className="text-[11px] text-[var(--studio-stone)]">
                          {m.kind === 'vad' ? 'VAD модель' : `Whisper${m.ramEstimateGb ? ` · ~${m.ramEstimateGb} ГБ ОЗУ` : ''}`}
                        </div>
                      </div>
                      <StudioBadge tone={m.exists ? 'emerald' : 'neutral'}>
                        {formatBytes(m.sizeBytes)}
                      </StudioBadge>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </StudioPanel>

      <div className="grid gap-4 lg:grid-cols-2">
        <StudioPanel
          title={
            <span className="flex items-center gap-2">
              <Download className="h-4 w-4 text-[var(--studio-red-text)]" />
              Установка / обновление (setup.ps1, SHA256)
            </span>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Вариант whisper.cpp</span>
                <select
                  aria-label="Вариант whisper.cpp"
                  value={setup.whisperVariant}
                  onChange={(e) => setSetup((s) => ({ ...s, whisperVariant: e.target.value as EnvSetupRequest['whisperVariant'] }))}
                  className="studio-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="blas">blas (OpenBLAS, рекомендован)</option>
                  <option value="cpu">cpu (без BLAS)</option>
                  <option value="cuda12">cuda12 (NVIDIA)</option>
                  <option value="cuda11">cuda11 (NVIDIA)</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Сборка FFmpeg</span>
                <select
                  aria-label="Сборка FFmpeg"
                  value={setup.ffmpegBuild}
                  onChange={(e) => setSetup((s) => ({ ...s, ffmpegBuild: e.target.value as EnvSetupRequest['ffmpegBuild'] }))}
                  className="studio-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="full">full (с фильтром whisper)</option>
                  <option value="essentials">essentials</option>
                </select>
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Модель для загрузки</span>
              <select
                aria-label="Модель для загрузки"
                value={setup.model}
                onChange={(e) => setSetup((s) => ({ ...s, model: e.target.value }))}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {WHISPER_MODEL_CATALOG.map((m) => (
                  <option key={m.filename} value={m.filename}>
                    {m.filename} ({m.diskGb})
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[var(--studio-ink)]">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={setup.skipFFmpeg}
                  onChange={(e) => setSetup((s) => ({ ...s, skipFFmpeg: e.target.checked }))}
                  className="accent-[var(--studio-red)]"
                />
                SkipFFmpeg
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={setup.skipWhisper}
                  onChange={(e) => setSetup((s) => ({ ...s, skipWhisper: e.target.checked }))}
                  className="accent-[var(--studio-red)]"
                />
                SkipWhisper
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={setup.skipModels}
                  onChange={(e) => setSetup((s) => ({ ...s, skipModels: e.target.checked }))}
                  className="accent-[var(--studio-red)]"
                />
                SkipModels
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={setup.force}
                  onChange={(e) => setSetup((s) => ({ ...s, force: e.target.checked }))}
                  className="accent-[var(--studio-red)]"
                />
                Force
              </label>
            </div>

            <button
              type="button"
              onClick={() => void handleStartSetup()}
              className="studio-btn-primary px-3.5 py-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" /> Запустить setup
            </button>
          </div>
        </StudioPanel>

        <StudioPanel title="Утилиты Whisper (tools\whisper)">
          <div className="space-y-3 text-xs">
            <label className="block">
              <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Утилита</span>
              <select
                aria-label="Утилита Whisper"
                value={util}
                onChange={(e) => setUtil(e.target.value as WhisperUtilCommand)}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value="whisper-bench">whisper-bench (замер скорости)</option>
                <option value="whisper-quantize">whisper-quantize (квантование модели)</option>
                <option value="whisper-vad-speech-segments">whisper-vad-speech-segments (сегменты речи)</option>
              </select>
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Модель</span>
                <select
                  aria-label="Модель для утилиты"
                  value={utilModel}
                  onChange={(e) => setUtilModel(e.target.value)}
                  className="studio-input w-full px-2.5 py-1.5 text-xs"
                >
                  {WHISPER_MODEL_CATALOG.map((m) => (
                    <option key={m.filename} value={m.filename}>{m.filename}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-mono text-[11px] text-[var(--studio-stone)]">Потоки</span>
                <input
                  type="number"
                  min={1}
                  max={64}
                  value={threads}
                  onChange={(e) => setThreads(Number(e.target.value))}
                  className="studio-input w-full px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </label>
            </div>

            {util === 'whisper-quantize' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  aria-label="Выходная модель"
                  value={outputModel}
                  onChange={(e) => setOutputModel(e.target.value)}
                  className="studio-input px-2.5 py-1.5 font-mono text-xs"
                />
                <select
                  aria-label="Тип квантования"
                  value={quantType}
                  onChange={(e) => setQuantType(e.target.value as typeof quantType)}
                  className="studio-input px-2.5 py-1.5 font-mono text-xs"
                >
                  {['q8_0', 'q5_0', 'q5_1', 'q4_0', 'q4_1'].map((q) => (
                    <option key={q} value={q}>{q}</option>
                  ))}
                </select>
              </div>
            )}

            {util === 'whisper-vad-speech-segments' && (
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Аудиофайл для VAD"
                  value={vadInputPath}
                  onChange={(e) => setVadInputPath(e.target.value)}
                  className="studio-input flex-1 px-2.5 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="studio-btn-secondary px-2.5 py-1.5"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleRunUtil()}
              className="studio-btn-ink px-3.5 py-1.5 text-xs"
            >
              <Play className="h-3.5 w-3.5" /> Запустить {util}
            </button>
          </div>
        </StudioPanel>
      </div>

      {jobMsg && (
        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--studio-ok-line)] bg-[var(--studio-ok-bg)] p-3 text-xs font-medium text-[var(--studio-ok)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{jobMsg}</span>
        </div>
      )}

      <FileBrowserModal
        open={pickerOpen}
        multiSelect={false}
        onClose={() => setPickerOpen(false)}
        onConfirm={(paths) => {
          if (paths[0]) setVadInputPath(paths[0]);
        }}
      />
    </div>
  );
}
