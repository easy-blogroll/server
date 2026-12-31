'use strict';

import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, HStack, Input, Modal } from 'rsuite';
import { request, settings } from '../../api/client.js';
import { CopyKey, RevealKey } from './key-controls.jsx';
import { Feedback } from '../forms.jsx';
import { useAction } from '../../hooks/use-action.js';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';

export function BuildSecretSettings() {
  const { t } = useTranslation();
  const showSuccess = useSettingsToast();
  const action = useAction();
  const [secret, setSecret] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const cancelButton = useRef(null);
  const path = settings + '/build-secret';

  function cancelReset() {
    action.clearMessage();
    setConfirming(false);
  }

  function resetSecret() {
    return action.run(async () => {
      await request(path + '/reset', 'POST', {});
      setSecret(null);
      setConfirming(false);
      showSuccess('secretReset');
    });
  }

  return <article id="build-secret-settings">
    <p>{t('buildSecretHint')}</p>
    <HStack className="key-actions" spacing="0.625rem">
      <div className="key-field">
        <Input id="build-secret" flex="1 1 0" minWidth={0} type={secret ? 'text' : 'password'} value={secret ?? ''}
          placeholder={secret ? undefined : '••••••••'} aria-label={t('buildSecret')} autoComplete="off" readOnly />
        <RevealKey appearance="subtle" visible={Boolean(secret)} label={t(secret ? 'hide' : 'show')} id="show-secret" shrink={0} aria-controls="build-secret" disabled={action.busy} onClick={() => action.run(async () => {
          setSecret(secret ? null : (await request(path)).secret);
        })} />
      </div>
      <CopyKey id="copy-secret" value={secret} load={async () => (await request(path)).secret} action={action} />
      <Button id="reset-secret" shrink={0} disabled={action.busy} onClick={() => {
        action.clearMessage();
        setConfirming(true);
      }}>{t('reset')}</Button>
    </HStack>
    {confirming && <Modal open size="xs" role="alertdialog" aria-describedby="reset-warning" backdrop="static"
      onClose={action.busy ? undefined : cancelReset} onEntered={() => cancelButton.current?.focus()}>
      <Modal.Header closeButton={false}><Modal.Title>{t('resetBuildSecret')}</Modal.Title></Modal.Header>
      <Modal.Body>
        <p id="reset-warning">{t('resetWarning')}</p>
        <Feedback message={action.message} />
      </Modal.Body>
      <Modal.Footer>
        <Button id="cancel-reset" ref={cancelButton} disabled={action.busy} onClick={cancelReset}>{t('cancel')}</Button>
        <Button id="confirm-reset" appearance="primary" color="red" disabled={action.busy} loading={action.busy}
          onClick={resetSecret}>{t('confirmReset')}</Button>
      </Modal.Footer>
    </Modal>}
    {!confirming && <Feedback message={action.message} />}
  </article>;
}
