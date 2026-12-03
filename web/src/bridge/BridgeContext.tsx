import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { BridgeMode, StudioWsEvent } from '../types/studio';
import { BridgeNetworkError, type StudioBridge } from './StudioBridge';
import { HttpWsBridge } from './HttpWsBridge';
import { MosaicBridge } from './MosaicBridge';
import { DemoFallbackBridge } from './DemoFallbackBridge';

export interface BridgeContextValue {
  bridge: StudioBridge;
  mode: BridgeMode;
  connectionStatus: 'checking' | 'connected' | 'disconnected' | 'reconnecting';
  fallbackReason: string | null;
  switchMode: (mode: BridgeMode) => Promise<void>;
  reconnectHttp: () => Promise<boolean>;
}

const BridgeContext = createContext<BridgeContextValue | null>(null);

export interface BridgeProviderProps {
  children: React.ReactNode;
  initialBridge?: StudioBridge;
}

export function BridgeProvider({ children, initialBridge }: BridgeProviderProps) {
  const [bridge, setBridge] = useState<StudioBridge>(() => {
    if (initialBridge) return initialBridge;
    if (MosaicBridge.isAvailable()) return new MosaicBridge();
    return new HttpWsBridge();
  });

  const [connectionStatus, setConnectionStatus] = useState<BridgeContextValue['connectionStatus']>(
    initialBridge ? 'connected' : 'checking',
  );
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);

  const probeAndConnect = useCallback(async (candidate: StudioBridge, allowDemoFallback: boolean) => {
    setConnectionStatus('checking');
    try {
      await candidate.health();
      setBridge((prev) => {
        if (prev !== candidate) prev.dispose?.();
        return candidate;
      });
      setFallbackReason(null);
      setConnectionStatus('connected');
      return true;
    } catch (err) {
      if (allowDemoFallback && err instanceof BridgeNetworkError) {
        candidate.dispose?.();
        const demo = new DemoFallbackBridge();
        setBridge((prev) => {
          if (prev !== demo) prev.dispose?.();
          return demo;
        });
        setFallbackReason('Локальный сервер FFmpeg Studio (127.0.0.1:4785) не запущен — активен режим предпросмотра.');
        setConnectionStatus('connected');
        return false;
      }
      setConnectionStatus('disconnected');
      return false;
    }
  }, []);

  useEffect(() => {
    if (initialBridge) return;
    void probeAndConnect(bridge, bridge.mode === 'http');
    // Run only once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unsub = bridge.subscribe((event: StudioWsEvent) => {
      if (event.type === 'connection') {
        setConnectionStatus(event.status);
      }
    });
    return () => {
      unsub();
    };
  }, [bridge]);

  const switchMode = useCallback(
    async (nextMode: BridgeMode) => {
      if (nextMode === 'demo') {
        const demo = new DemoFallbackBridge();
        setBridge((prev) => {
          prev.dispose?.();
          return demo;
        });
        setFallbackReason('Режим предпросмотра включён вручную.');
        setConnectionStatus('connected');
        return;
      }
      if (nextMode === 'mosaic') {
        const mosaic = new MosaicBridge();
        await probeAndConnect(mosaic, false);
        return;
      }
      const http = new HttpWsBridge();
      await probeAndConnect(http, false);
    },
    [probeAndConnect],
  );

  const reconnectHttp = useCallback(async () => {
    const http = new HttpWsBridge();
    return probeAndConnect(http, false);
  }, [probeAndConnect]);

  const value = useMemo<BridgeContextValue>(
    () => ({
      bridge,
      mode: bridge.mode,
      connectionStatus,
      fallbackReason,
      switchMode,
      reconnectHttp,
    }),
    [bridge, connectionStatus, fallbackReason, switchMode, reconnectHttp],
  );

  return <BridgeContext.Provider value={value}>{children}</BridgeContext.Provider>;
}

export function useStudioBridge(): BridgeContextValue {
  const ctx = useContext(BridgeContext);
  if (!ctx) {
    throw new Error('useStudioBridge must be used inside <BridgeProvider>');
  }
  return ctx;
}
