// One toast at a time, with an optional "Fortryd" that stays for 5 seconds.
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

interface Toast {
  id: number;
  text: string;
  undo?: () => void;
}
const Ctx = createContext<(text: string, undo?: () => void) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number>(0);
  const show = useCallback((text: string, undo?: () => void) => {
    window.clearTimeout(timer.current);
    const id = Date.now();
    setToast({ id, text, undo });
    timer.current = window.setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 5000);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo!();
                setToast(null);
              }}
            >
              Fortryd
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}
