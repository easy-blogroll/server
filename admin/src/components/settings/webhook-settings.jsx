'use strict';

import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Message, Modal, Text, VStack } from 'rsuite';
import { request, webhooks } from '../../api/client.js';
import { Feedback, Field, onForm, Submit } from '../forms.jsx';
import { useAction } from '../../hooks/use-action.js';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';
import { formatRequestError } from '../../i18n/request-error.js';
import { SettingsPlaceholder } from './settings-placeholder.jsx';

function WebhookLoadError({ error, retry }) {
  const { t } = useTranslation();
  return <div><p role="alert">{formatRequestError(t, error, { fallback: 'webhookLoadFailed' })}</p>
    <Button onClick={retry}>{t('retry')}</Button></div>;
}

export function WebhookSettings({ deployment }) {
  const { t } = useTranslation();
  const toast = useSettingsToast();
  const { targets, refresh } = deployment;
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const cancelRemoveButton = useRef(null);

  function cancelRemove() {
    action.clearMessage();
    setRemoving(null);
  }

  function webhookMissing() {
    setEditing(null);
    setRemoving(null);
    toast('webhookMissing', 'warning');
    return refresh();
  }

  function removeWebhook() {
    return action.run(async () => {
      await request(webhooks + '/' + removing.id, 'DELETE');
      await refresh();
      if (editing?.id === removing.id) setEditing(null);
      setRemoving(null);
      toast('webhookRemoved');
    }, webhookMissing);
  }

  function save({ name, url }, form) {
    return action.run(async () => {
      if (!targets.data) return;
      const data = { name };
      if (url || !editing) data.url = url;
      if (editing) await request(webhooks + '/' + editing.id, 'PATCH', data);
      else await request(webhooks, 'POST', data);
      form.elements.url.value = '';
      form.reset();
      setAdding(false);
      setEditing(null);
      await refresh();
      toast('webhookSaved');
    }, editing ? webhookMissing : undefined);
  }

  return <article id="webhook-settings">
    <div className="setting-row"><div><h3>Webhook</h3><p>{t('webhookHint')}</p></div>
      <Button appearance="primary" id="add-webhook" disabled={!targets.data} onClick={() => {
        action.clearMessage();
        setAdding(true);
      }}>{t('addWebhook')}</Button></div>
      {targets.error ? <WebhookLoadError error={targets.error} retry={() => refresh()} />
        : !targets.data ? <SettingsPlaceholder rows={3} /> : <>
          {!targets.data.length && <Message id="webhook-warning" type="warning" role="status">{t('noTargets')}</Message>}
          {targets.data.length > 0 && <div className="webhook-list">{targets.data.map(target => <div key={target.id} className="setting-row">
              <VStack flex={1} className="settings-item-name" spacing={0}>
                <strong>{target.name}</strong>
                <Text as="small" size="sm" muted>{target.hostname}</Text>
              </VStack>
              <Button id={'edit-webhook-' + target.id} appearance="ghost" disabled={action.busy}
                onClick={() => { action.clearMessage(); setEditing(target); }}>{t('edit')}</Button>
              <Button id={'remove-webhook-' + target.id} appearance="ghost" color="red" disabled={action.busy} onClick={() => {
                action.clearMessage();
                setRemoving(target);
              }}>{t('remove')}</Button>
            </div>)}</div>}
        </>}
      {(adding || editing) && <Modal open size="xs" onClose={action.busy ? undefined : () => { setAdding(false); setEditing(null); }}>
      <Modal.Header><Modal.Title>{editing ? t('editWebhook') : t('addWebhook')}</Modal.Title></Modal.Header>
      <form key={editing?.id || 'new'} id="webhook-form" method="post" onSubmit={onForm(save)}>
        <Modal.Body>
        <Field autoFocus id="webhook-name" name="name" label={t('webhookName')} defaultValue={editing?.name || ''} autoComplete="off" />
        <Field id="webhook-url" name="url" label={t('webhookUrl')} type="url" required={!editing}
          hint={editing ? t('keepUrl') : undefined} autoComplete="off" spellCheck={false} />
        <Feedback message={action.message} nameLabel="webhookName" /></Modal.Body>
        <Modal.Footer><Submit busy={action.busy} disabled={!targets.data}>{editing ? t('save') : t('addWebhook')}</Submit>
          <Button disabled={action.busy} onClick={() => { setAdding(false); setEditing(null); }}>{t('cancel')}</Button>
        </Modal.Footer>
      </form></Modal>}

    {removing && <Modal open size="xs" role="alertdialog" aria-describedby="remove-webhook-warning" backdrop="static"
      onClose={action.busy ? undefined : cancelRemove} onEntered={() => cancelRemoveButton.current?.focus()}>
      <Modal.Header closeButton={false}><Modal.Title>{t('removeWebhook')}</Modal.Title></Modal.Header>
      <Modal.Body>
        <p id="remove-webhook-warning">{t('removeWebhookWarning', { name: removing.name, hostname: removing.hostname })}</p>
        <Feedback message={action.message} />
      </Modal.Body>
      <Modal.Footer>
        <Button id="cancel-remove-webhook" ref={cancelRemoveButton} disabled={action.busy} onClick={cancelRemove}>{t('cancel')}</Button>
        <Button id="confirm-remove-webhook" appearance="primary" color="red" disabled={action.busy} loading={action.busy}
          onClick={removeWebhook}>{t('remove')}</Button>
      </Modal.Footer>
    </Modal>}
  </article>;
}
