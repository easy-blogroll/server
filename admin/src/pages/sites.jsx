'use strict';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Notification, Pagination, Placeholder, SelectPicker, VisuallyHidden } from 'rsuite';
import { moderate, request } from '../api/client.js';
import { ImportResult, ImportSites } from '../components/import-sites.jsx';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowsRotate } from '@fortawesome/free-solid-svg-icons';
import { moveSites } from '../components/site-order.jsx';
import { eligible, SiteDialog, SiteTable } from '../components/site-table.jsx';
import { formatRequestError } from '../i18n/request-error.js';

export function Sites({ busy, setBusy, importing, onCloseImport, onPublishedChange, onOpenImport, onDeploy, deploymentBusy, children }) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState({ status: 'all', q: '', page: 1, limit: 10 });
  const [searchPending, setSearchPending] = useState(false);
  const [composing, setComposing] = useState(false);
  const ordering = useRef(false);
  const requestVersion = useRef(0);
  const [result, setResult] = useState(null);
  const [listError, setListError] = useState(null);
  const [selected, setSelected] = useState([]);
  const [notice, setNotice] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const { status, q, page, limit } = filters;
  const trashed = status === 'deleted';
  const [dialog, setDialog] = useState(null);
  const frame = useRef(null);
  const focusHandle = useRef(null);
  const focusStatus = useRef(false);
  const operations = trashed ? ['restore', 'purge'] : ['approve', 'delete'];

  useEffect(() => {
    if (!busy && focusHandle.current !== null) {
      document.getElementById('move-site-' + focusHandle.current)?.querySelector('button')?.focus();
      focusHandle.current = null;
    }
    if (!busy && focusStatus.current) {
      focusStatus.current = false;
      document.getElementById('status-' + status)?.focus({ preventScroll: true });
    }
  }, [busy, status, result]);

  useEffect(() => {
    if (!window.ResizeObserver) return;
    const container = frame.current;
    const observer = new window.ResizeObserver(([entry]) => {
      container.style.setProperty('--controls-height', entry.target.offsetHeight + 'px');
    });
    observer.observe(container.querySelector('thead'));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!searchPending || composing) return;
    const timer = setTimeout(() => setSearchPending(false), 500);
    return () => clearTimeout(timer);
  }, [q, searchPending, composing]);

  useEffect(() => {
    if (searchPending) return;
    // A new filters object also triggers a refresh after moderation.
    const { status, q, page, limit } = filters;
    const version = requestVersion.current;
    const params = new URLSearchParams({ status, page, limit });
    if (q.trim()) params.set('q', q.trim());
    request('/api/admin/v1/sites?' + params).then(data => {
      if (requestVersion.current !== version) return;
      const lastPage = Math.max(1, Math.ceil(data.total / limit));
      if (page > lastPage) {
        setFilters(current => ({ ...current, page: lastPage }));
      } else {
        setResult(data);
      }
    }).catch(error => { if (requestVersion.current === version) setListError(error); });
    return () => { requestVersion.current += 1; };
  }, [filters, searchPending]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function reload(changes = {}) {
    requestVersion.current++;
    setSelected([]);
    setListError(null);
    setResult(null);
    setFilters(current => ({ ...current, ...changes }));
  }

  function filter(changes) {
    setNotice(null);
    reload({ page: 1, ...changes });
  }

  function search(value) {
    setSearchPending(true);
    filter({ q: value });
  }

  function selectedFor(operation) {
    if (!result) return [];
    const applicable = result.items.filter(site => eligible(site, operation)).map(site => site.id);
    return selected.filter(id => applicable.includes(id));
  }

  function complete(key, { changedCount, approvedListChanged }, changes) {
    setNotice({ key, changedCount });
    reload(changes);
    if (approvedListChanged) onPublishedChange();
  }

  function imported(response) {
    onCloseImport();
    setNotice(null);
    const { skipped, changedCount, approvedListChanged } = response;
    if (changedCount) {
      setSearchPending(false);
      setComposing(false);
      reload({ status: 'approved', q: '', page: 1 });
    }
    if (skipped.length) {
      setImportResult(response);
    } else {
      setNotice({ key: 'importResult', changedCount });
      if (approvedListChanged) onPublishedChange();
    }
  }

  function dismissImportResult() {
    setImportResult(null);
    if (importResult.approvedListChanged) onPublishedChange();
  }

  function actOn(operation, site) {
    const ids = site ? [site.id] : selectedFor(operation);
    const action = { operation, ids, bulk: !site, site: site ?? result.items.find(row => row.id === ids[0]) };
    if (operation === 'delete' || operation === 'purge') setDialog(action);
    else mutate(action);
  }

  async function mutate({ operation, ids, bulk }) {
    setDialog(null);
    setBusy(true);
    setNotice(null);
    try {
      const response = await moderate(operation, ids, bulk);
      focusStatus.current = true;
      complete(operation + 'Result', response);
    } catch (error) {
      setNotice({ error });
    } finally {
      setBusy(false);
    }
  }

  const sortable = status === 'approved' && !q.trim() && !composing && result?.items.length > 1
    && Number.isSafeInteger(result.sitesRevision);

  async function reorder(source, target, edge) {
    if (!sortable || busy || ordering.current) return;
    const items = moveSites(result.items, selected, source, target, edge);
    if (items.every((site, index) => site === result.items[index])) return;
    ordering.current = true;
    focusHandle.current = source;
    setBusy(true);
    setNotice(null);
    setResult({ ...result, items });
    try {
      const response = await request('/api/admin/v1/sites/order', 'PATCH', {
        page, limit, sitesRevision: result.sitesRevision, orderedIds: items.map(site => site.id),
      }, AbortSignal.timeout(15000));
      setResult({ ...result, items, sitesRevision: response.sitesRevision });
      setNotice({ key: 'orderResult', changedCount: response.changedCount });
      if (response.approvedListChanged) onPublishedChange();
    } catch (error) {
      if (error.code === 'ORDER_CONFLICT' || !error.status || error.code === 'TIMEOUT' || [408, 504].includes(error.status)) {
        focusStatus.current = true;
        reload();
        setNotice({ error: { code: error.code === 'ORDER_CONFLICT' ? 'ORDER_CONFLICT' : 'orderUnknown' } });
      } else {
        setResult(result);
        setNotice({ error });
      }
    } finally {
      ordering.current = false;
      setBusy(false);
    }
  }

  function goTo(page) {
    filter({ page });
    frame.current.scrollIntoView({ block: 'start' });
  }

  const last = Math.max(1, Math.ceil((result?.total || 0) / limit));
  const fallback = listError ? <div id="sites-error" role="alert">
    <p>{formatRequestError(t, listError, { fallback: 'listFailed' })}</p>
    <Button onClick={() => reload()}>{t('retry')}</Button>
  </div> : !result ? <div role="status">
    <VisuallyHidden>{t('loading')}</VisuallyHidden>
    <Placeholder.Grid aria-hidden="true" columns={trashed ? 5 : 4} />
  </div> : <p id="sites-empty">{t('noSites')}</p>;

  return <><main className="moderation">
    <section className="sites-title">
      <h1>{t('sites')}</h1>
      <Button id="open-link-import" disabled={busy} onClick={onOpenImport}>{t('importLinks')}</Button>
      <Button id="deploy-now" appearance="primary" disabled={deploymentBusy} onClick={onDeploy}>
        <FontAwesomeIcon icon={faArrowsRotate} />{t('redeploy')}
      </Button>
    </section>
    <div className="site-frame" ref={frame}>
      <SiteTable items={result?.items ?? []} trashed={trashed} operations={operations} busy={busy}
        onMove={sortable ? reorder : null} selected={selected} setSelected={setSelected} onAction={actOn} onDetail={site => setDialog({ site })} fallback={fallback}>
        <div className="site-tools">
          <div role="group" aria-label={t('status')} className="status-filters">
            {['all', 'pending', 'approved', 'deleted'].map(key =>
              <Button key={key} id={'status-' + key} aria-pressed={status === key} disabled={busy}
                onClick={() => filter({ status: key })} appearance="subtle">
                {t(key)}<small>{result?.counts?.[key]}</small>
              </Button>)}
          </div>
          <Input id="site-query" type="search" aria-label={t('search')} placeholder={t('searchHint')} value={q} disabled={busy}
            onChange={search} onCompositionStart={() => setComposing(true)}
            onCompositionEnd={event => { setComposing(false); search(event.currentTarget.value); }} />
        </div>
        <div className="site-bulk">
          <span>{t('selected', { count: selected.length })}</span>
          {sortable && <small>{t('orderHint')}</small>}
          {operations.map(op => {
            const count = selectedFor(op).length;
            return <Button key={op} id={'bulk-' + op} disabled={busy || !count} className={'site-' + op}
              onClick={() => actOn(op)}>{t(op)} ({count})</Button>;
          })}
        </div>
      </SiteTable>
      {result && <footer className="site-pages">
        <span aria-live="polite">{t('siteRange', {
          start: result.total ? (page - 1) * limit + 1 : 0, end: Math.min(page * limit, result.total), total: result.total,
        })}</span>
        <SelectPicker id="site-limit" aria-label={t('pageSize')} label={t('pageSize')} value={limit} disabled={busy} placement="autoVerticalEnd"
          searchable={false} cleanable={false} responsive={false} renderValue={value => String(value)}
          data={[10, 20, 50, 100].map(size => ({ value: size, label: String(size) }))}
          onChange={limit => filter({ limit })} />
        <div className="page-buttons">
          <Button id="previous-page" aria-label={t('previous')} disabled={busy || page <= 1} onClick={() => goTo(page - 1)}>‹</Button>
          <Pagination total={Math.max(1, result.total)} activePage={page} limit={limit} disabled={busy} maxButtons={5}
            onChangePage={goTo} />
          <Button id="next-page" aria-label={t('next')} disabled={busy || page >= last} onClick={() => goTo(page + 1)}>›</Button>
        </div>
      </footer>}
    </div>
  </main>
  {dialog && <SiteDialog key={dialog.operation ?? 'detail'} dialog={dialog} onClose={() => setDialog(null)}
    onAction={actOn} onConfirm={() => mutate(dialog)} />}
  {importing && <ImportSites onClose={onCloseImport} onImport={imported} />}
  {importResult && <ImportResult result={importResult} onClose={dismissImportResult} />}
  <div className="toast-stack">
    {notice && <Notification id="moderation-result" type={notice.error ? 'error' : 'success'}
      closable onClose={() => setNotice(null)} role={notice.error ? 'alert' : 'status'}>
      {notice.error ? <>
        {formatRequestError(t, notice.error, { notFound: 'siteNotFound' })}
        <Button id="refresh-sites" appearance="link" onClick={() => filter({ page })}>{t('refresh')}</Button>
      </> : t(notice.key, { count: notice.changedCount })}
    </Notification>}
    {children}
  </div>
  </>;
}
