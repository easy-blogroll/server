'use strict';

import { useCallback, useEffect, useRef, useState } from 'react';
import { request, webhooks } from '../api/client.js';

export function useDeployment() {
  const [targets, setTargets] = useState({});
  const [outcome, setOutcome] = useState(null);
  const [pending, setPending] = useState(false);
  const needsOffer = useRef(false);
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++revision.current;
    setTargets(current => ({ data: current.data, loading: true }));
    let result;
    try {
      result = { data: await request(webhooks) };
    } catch (error) {
      result = { error };
    }
    if (version === revision.current) setTargets(result);
  }, []);

  useEffect(() => {
    refresh();
    return () => { revision.current += 1; };
  }, [refresh]);

  const available = !targets.loading && Boolean(targets.data?.length);
  useEffect(() => {
    if (!needsOffer.current || targets.loading || !targets.data) return;
    needsOffer.current = false;
    if (available) setPending(true);
  }, [targets, available]);

  useEffect(() => {
    if (outcome?.kind !== 'success') return;
    const timer = setTimeout(() => setOutcome(null), 5000);
    return () => clearTimeout(timer);
  }, [outcome]);

  function offer() {
    needsOffer.current = true;
    refresh();
  }

  async function deploy(retry = false) {
    if (!retry) setPending(false);
    setOutcome(null);
    setBusy(true);
    try {
      const { results } = await request(webhooks + '/deploy', 'POST', {});
      const failures = results.filter(target => !target.ok);
      setOutcome(failures.length ? { kind: 'retry', failures, sent: results.length - failures.length } : { kind: 'success', sent: results.length });
    } catch (error) {
      setOutcome({ kind: 'retry', error });
      refresh();
    } finally {
      setBusy(false);
    }
  }

  const toast = pending && available && outcome?.kind !== 'retry'
    ? { kind: 'confirm', previousSuccess: outcome?.kind === 'success' ? outcome : null }
    : targets.error && needsOffer.current && !outcome ? { kind: 'loadError' } : outcome;
  function dismiss() {
    if (toast?.kind === 'confirm') setPending(false);
    if (toast?.kind === 'loadError') {
      needsOffer.current = false;
      setTargets(current => ({ ...current }));
    }
    setOutcome(null);
  }
  return {
    targets, refresh, offer, deploy, busy, toast, dismiss, available,
  };
}
