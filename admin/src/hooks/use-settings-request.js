'use strict';

import { useCallback, useEffect, useState } from 'react';

export function useSettingsRequest(load, enabled = true) {
  const [result, setResult] = useState({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    load().then(
      data => { if (active) setResult({ load, data }); },
      error => { if (active) setResult({ load, error }); },
    );
    return () => { active = false; };
  }, [load, enabled, attempt]);

  const retry = useCallback(() => {
    setResult({});
    setAttempt(current => current + 1);
  }, []);
  return { ...(result.load === load ? result : {}), retry };
}
