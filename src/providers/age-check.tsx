import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';

import { ageCheckRequired } from '@/lib/age';

type AgeCheckState = {
  /** null while the phone is still working out whether the check applies. */
  required: boolean | null;
  pass: () => void;
};

const AgeCheckContext = createContext<AgeCheckState | null>(null);

export function useAgeCheck() {
  const value = use(AgeCheckContext);
  if (!value) throw new Error('useAgeCheck must be used inside <AgeCheckProvider>');
  return value;
}

export function AgeCheckProvider({ children }: PropsWithChildren) {
  const [required, setRequired] = useState<boolean | null>(null);

  useEffect(() => {
    ageCheckRequired().then(setRequired);
  }, []);

  const pass = useCallback(() => setRequired(false), []);
  const value = useMemo(() => ({ required, pass }), [required, pass]);
  return <AgeCheckContext value={value}>{children}</AgeCheckContext>;
}
