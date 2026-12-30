'use strict';

import { useState } from 'react';

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  async function run(action, onNotFound) {
    setMessage(null);
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (onNotFound && error?.status === 404 && error.code === 'NOT_FOUND') await onNotFound();
      else setMessage(error);
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, run, clearMessage: () => setMessage(null) };
}
