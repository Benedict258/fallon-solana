import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MotionConfig, useReducedMotion } from "framer-motion";

const MotionPreference = createContext({ reduced: false, manual: false, setManual: (_value: boolean) => {} });
export function MotionProvider({ children }: { children: ReactNode }) {
  const system = useReducedMotion();
  const [manual, setManual] = useState(false);
  useEffect(() => { setManual(localStorage.getItem("fallon-reduce-motion") === "true"); }, []);
  useEffect(() => { document.documentElement.dataset['reduceMotion'] = String(manual); }, [manual]);
  function change(value: boolean) { localStorage.setItem("fallon-reduce-motion", String(value)); setManual(value); }
  return <MotionPreference.Provider value={{ reduced: Boolean(system) || manual, manual, setManual: change }}><MotionConfig reducedMotion={manual ? "always" : "user"}>{children}</MotionConfig></MotionPreference.Provider>;
}
export function useMotionPreference() { return useContext(MotionPreference); }