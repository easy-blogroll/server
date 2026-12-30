'use strict';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'rsuite';
import { passkeys, registerPasskey, request } from '../../api/client.js';
import { Feedback, Field, onForm, Submit } from '../forms.jsx';
import { useAction } from '../../hooks/use-action.js';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';
import { useSettingsRequest } from '../../hooks/use-settings-request.js';
import { SettingsLoadError, SettingsPlaceholder } from './settings-placeholder.jsx';

const loadPasskeys = () => request(passkeys);

function RenamePasskey({ passkey, onClose, onSave, onNotFound }) {
  const { t } = useTranslation();
  const action = useAction();
  const nameInput = useRef(null);

  function save({ name }) {
    return action.run(async () => {
      const trimmedName = name.trim();
      if (!trimmedName) {
        throw Object.assign(new Error('Empty passkey name'), { code: 'REQUIRED', field: 'name' });
      }
      if ([...trimmedName].length > 32768) {
        throw Object.assign(new Error('Long passkey name'), { code: 'TOO_LONG', field: 'name', params: { max: 32768 } });
      }
      const saved = await request(passkeys + '/' + passkey.id, 'PATCH', { name: trimmedName });
      onSave(saved);
    }, onNotFound);
  }

  return <Modal open size="xs" onClose={action.busy ? undefined : onClose} onEntered={() => nameInput.current?.focus()}>
    <Modal.Header closeButton={false}><Modal.Title>{t('renamePasskey')}</Modal.Title></Modal.Header>
    <form id="rename-passkey-form" method="post" onSubmit={onForm(save)}>
      <Modal.Body>
        <Field ref={nameInput} id="passkey-name" name="name" label={t('passkeyName')}
          defaultValue={passkey.name} autoComplete="off" readOnly={action.busy} />
        <Feedback message={action.message} nameLabel="passkeyName" />
      </Modal.Body>
      <Modal.Footer>
        <Submit busy={action.busy} disabled={action.busy}>{t('save')}</Submit>
        <Button type="button" appearance="subtle" disabled={action.busy} onClick={onClose}>{t('cancel')}</Button>
      </Modal.Footer>
    </form>
  </Modal>;
}

export function PasskeySettings() {
  const { t, i18n } = useTranslation();
  const toast = useSettingsToast();
  const addButton = useRef(null);
  const focusAfterRemoval = useRef(false);
  const list = useSettingsRequest(loadPasskeys);
  const [editing, setEditing] = useState(null);
  const [updatedKeys, setKeys] = useState(null);
  const keys = updatedKeys ?? list.data;
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);

  useEffect(() => {
    if (focusAfterRemoval.current && !removing && !action.busy) {
      focusAfterRemoval.current = false;
      addButton.current?.focus();
    }
  }, [removing, action.busy]);

  function passkeyMissing() {
    setEditing(null);
    setRemoving(null);
    setKeys(null);
    list.retry();
    toast('passkeyMissing', 'warning');
  }

  return <section id="passkeys">
    <div className="setting-row"><div><h3>{t('passkeys')}</h3><p>{t('passkeyHint')}</p></div>
      <Button id="add-passkey" ref={addButton} appearance="primary" disabled={!keys || action.busy}
        onClick={() => { action.clearMessage(); setAdding(true); }}>{t('addPasskey')}</Button></div>
    {list.error ? <SettingsLoadError {...list} /> : !keys && <SettingsPlaceholder rows={3} />}
    <div className="passkeys">{keys?.map(key => <div className="setting-row device" key={key.id}>
      <div><strong className="settings-item-name">{key.name}</strong>{key.registeredAt && <p><time dateTime={key.registeredAt}>{t('registeredOn', {
        date: new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(key.registeredAt)),
      })}</time></p>}</div>
      <Button aria-label={t('renamePasskeyLabel', { name: key.name })} onClick={() => setEditing(key)}>{t('rename')}</Button>
      <Button appearance="subtle" color="red" aria-label={t('remove') + ' ' + key.name}
        onClick={() => { action.clearMessage(); setRemoving(key); }}>{t('remove')}</Button>
    </div>)}</div>
    {adding && <Modal open size="xs" onClose={action.busy ? undefined : () => setAdding(false)}>
      <Modal.Header><Modal.Title>{t('addPasskey')}</Modal.Title></Modal.Header>
      <form id="add-passkey-form" onSubmit={onForm(({ name }) => action.run(async () => {
        const key = await registerPasskey(i18n.resolvedLanguage, name.trim());
        setKeys(current => [...(current ?? list.data), key]);
        setAdding(false);
        toast('passkeyAdded');
      }))}><Modal.Body><Field name="name" label={t('passkeyName')} required={false} autoFocus hint={t('optionalName')} />
          <Feedback message={action.message} /></Modal.Body>
        <Modal.Footer><Button onClick={() => setAdding(false)} disabled={action.busy}>{t('cancel')}</Button>
          <Submit busy={action.busy}>{t('addPasskey')}</Submit></Modal.Footer></form></Modal>}
    {removing && <Modal open size="xs" role="alertdialog" onClose={action.busy ? undefined : () => setRemoving(null)}>
      <Modal.Header><Modal.Title>{t('remove')} {removing.name}</Modal.Title></Modal.Header>
      <Modal.Body><p>{t('removeDevice', { name: removing.name })}</p><Feedback message={action.message} /></Modal.Body>
      <Modal.Footer><Button autoFocus disabled={action.busy} onClick={() => setRemoving(null)}>{t('cancel')}</Button>
        <Button id="confirm-remove-passkey" appearance="primary" color="red" disabled={action.busy} onClick={() => action.run(async () => {
          await request(passkeys + '/' + removing.id, 'DELETE');
          setKeys(current => (current ?? list.data).filter(item => item.id !== removing.id));
          focusAfterRemoval.current = true;
          setRemoving(null);
          toast('passkeyRemoved');
        }, passkeyMissing)}>{t('remove')}</Button></Modal.Footer></Modal>}
    {editing && <RenamePasskey passkey={editing} onNotFound={passkeyMissing} onClose={() => setEditing(null)} onSave={saved => {
      setKeys(current => (current ?? list.data).map(key => key.id === saved.id ? saved : key));
      setEditing(null);
      toast('passkeyRenamed');
    }} />}
  </section>;
}
