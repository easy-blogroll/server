'use strict';

import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Modal, VisuallyHidden } from 'rsuite';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { SiteOrder } from './site-order.jsx';
import { faTrashCan } from '@fortawesome/free-regular-svg-icons';

export function eligible(site, operation) {
  if (site.deletedAt) return operation === 'restore' || operation === 'purge';
  return operation === 'delete' || (operation === 'approve' && !site.isApproved);
}

function Address({ value }) {
  const url = URL.parse(value);
  return /^https?:\/\//i.test(value) && url?.hostname && !url.username && !url.password
    ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : value;
}

export function SiteDialog({ dialog, onClose, onAction, onConfirm }) {
  const { t } = useTranslation();
  const cancel = useRef(null);
  const { site, operation, ids } = dialog;
  const title = operation
    ? t(operation + (ids.length === 1 ? 'One' : 'Many'), { name: site?.siteName, count: ids.length })
    : site.siteName;
  const actions = site?.deletedAt ? ['restore', 'purge'] : site?.isApproved ? [] : ['approve', 'delete'];
  return <Modal open size="xs" className="site-dialog" backdrop="static" aria-labelledby="site-dialog-title"
    role={operation ? 'alertdialog' : 'dialog'} onClose={onClose} onEntered={() => cancel.current?.focus()}>
    <Modal.Header closeButton={!operation}><Modal.Title id="site-dialog-title">{title}</Modal.Title></Modal.Header>
    {operation ? <>
      <Modal.Body>{t(operation + 'Hint')}</Modal.Body>
      <Modal.Footer>
        <Button id="cancel-site-action" autoFocus ref={cancel} onClick={onClose}>{t('cancel')}</Button>
        <Button id="confirm-site-action" appearance="primary" color="red" onClick={onConfirm}>{t(operation)}</Button>
      </Modal.Footer>
    </> : <>
      <Modal.Body>
        <Address value={site.siteUrl} />
        <p>{site.siteDescription || t('noDescription')}</p>
        {site.faviconUrl && <p>{t('favicon')} · <Address value={site.faviconUrl} /></p>}
      </Modal.Body>
      {!!actions.length && <Modal.Footer>{actions.map(op =>
        <Button key={op} appearance="primary" color={['purge', 'delete'].includes(op) ? 'red' : 'blue'}
          onClick={() => onAction(op, site)}>{t(op)}</Button>)}</Modal.Footer>}
    </>}
  </Modal>;
}

function SiteTime({ value, label }) {
  if (!value) return <td />;
  const date = new Date(value);
  const pad = number => String(number).padStart(2, '0');
  return <td className="site-time"><time dateTime={value} data-label={label}>
    {date.getFullYear()}-{pad(date.getMonth() + 1)}-{pad(date.getDate())} {pad(date.getHours())}:{pad(date.getMinutes())}
  </time></td>;
}

export function SiteTable({ items, trashed, operations, busy, selected, setSelected, onAction, onDetail, onMove, children, fallback }) {
  const { t } = useTranslation();
  const allSelected = selected.length > 0 && selected.length === items.length;
  return <table className={trashed ? 'recycle' : onMove ? 'sortable' : ''} aria-label={t('sites')}>
    <thead>
      <tr><td colSpan={trashed ? 6 : 5}>{children}</td></tr>
      <tr className="site-row">
        <th scope="col"><Checkbox inputProps={{ id: 'select-page' }} checked={allSelected} disabled={busy || !items.length}
          indeterminate={!!selected.length && !allSelected}
          onChange={() => setSelected(allSelected ? [] : items.map(site => site.id))}>
          <span className="select-page-label">{t('selectPage')}</span>
        </Checkbox></th>
        <th scope="col">{t('site')}</th><th scope="col">{t(trashed ? 'priorStatus' : 'status')}</th>
        <th scope="col">{t('createdAt')}</th>
        {trashed && <th scope="col">{t('deletedAt')}</th>}<th scope="col">{t('actions')}</th>
      </tr>
    </thead>
    <tbody>{items.length ? items.map(site => {
      const checked = selected.includes(site.id);
      return <tr key={site.id} id={'site-' + site.id} className={'site-row' + (checked ? ' is-selected' : '')}>
        <td className="site-selection">
          {onMove && <SiteOrder site={site} items={items} selected={selected} busy={busy} onMove={onMove} />}
          <Checkbox inputProps={{ id: 'select-site-' + site.id }} checked={checked} disabled={busy}
            onChange={(_, next) => setSelected(next ? [...selected, site.id] : selected.filter(id => id !== site.id))}>
            <VisuallyHidden>{t('selectSite', { name: site.siteName })}</VisuallyHidden>
          </Checkbox></td>
        <td><Button className="site-summary" disabled={busy} appearance="subtle" onClick={() => onDetail(site)}>
          <span>{site.siteName}<small>{site.siteUrl.replace(/^https?:\/\//i, '')}</small></span>
        </Button></td>
        <td><span className={'site-badge ' + (site.isApproved ? 'approved' : 'pending')}>
          {t(site.isApproved ? 'approved' : 'pending')}
        </span></td>
        <SiteTime value={site.createdAt} label={t('createdAt')} />
        {trashed && <SiteTime value={site.deletedAt} label={t('deletedAt')} />}
        <td className="site-actions">{operations.filter(op => eligible(site, op)).map(op =>
          <Button key={op} id={op + '-site-' + site.id} disabled={busy}
            className={'site-' + op} appearance="subtle" onClick={() => onAction(op, site)}
            aria-label={t(op) + ' ' + site.siteName}>
            {op === 'delete' ? <FontAwesomeIcon icon={faTrashCan} /> : t(op)}
          </Button>)}</td>
      </tr>;
    }) : <tr><td className="site-fallback" colSpan={trashed ? 6 : 5}>{fallback}</td></tr>}</tbody>
  </table>;
}
