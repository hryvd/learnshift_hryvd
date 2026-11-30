import { create } from 'zustand';

/** Live, non-persisted session state: the demo session and transient UI. */
type Session = {
  /** Minutes into the current ShortVids session (the live demo session). */
  simMinutes: number;
  shiftOpen: boolean;
  /** Epoch ms when an active focus session ends; null when not focusing. */
  focusUntil: number | null;
  /** Bumped to replay a scenario even if it is already on screen. */
  scenarioRun: number;
  /** The time request sent from the lock screen in this session. */
  lockRequestId: string | null;
  /** Epoch ms when the last Sentinel overlay card appeared. */
  lastCardAt: number | null;
  /** Transient student toast message (e.g., daily reward cap). */
  toast: string | null;
  /** True while the waving Paty launch intro covers the app. */
  splashActive: boolean;
  setSimMinutes: (n: number) => void;
  setShiftOpen: (v: boolean) => void;
  setFocusUntil: (t: number | null) => void;
  bumpScenario: () => void;
  setLockRequestId: (id: string | null) => void;
  setLastCardAt: (t: number | null) => void;
  showToast: (msg: string | null) => void;
  setSplashActive: (active: boolean) => void;
};

export const useSession = create<Session>()((set) => ({
  simMinutes: 0,
  shiftOpen: false,
  focusUntil: null,
  scenarioRun: 0,
  lockRequestId: null,
  lastCardAt: null,
  toast: null,
  splashActive: true,
  setSimMinutes: (simMinutes) => set({ simMinutes }),
  setShiftOpen: (shiftOpen) => set({ shiftOpen }),
  setFocusUntil: (focusUntil) => set({ focusUntil }),
  bumpScenario: () => set((s) => ({ scenarioRun: s.scenarioRun + 1 })),
  setLockRequestId: (lockRequestId) => set({ lockRequestId }),
  setLastCardAt: (lastCardAt) => set({ lastCardAt }),
  showToast: (toast) => set({ toast }),
  setSplashActive: (splashActive) => set({ splashActive }),
}));
