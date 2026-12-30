'use strict';

import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { Button, HStack, Input, Modal, Tag } from 'rsuite';
import { CopyKey, RevealKey } from './key-controls.jsx';
import { request, totp } from '../../api/client.js';
import { Feedback, Field, onForm, Submit, TotpField } from '../forms.jsx';
import { useAction } from '../../hooks/use-action.js';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';
import { useSettingsRequest } from '../../hooks/use-settings-request.js';
import { SettingsLoadError, SettingsPlaceholder } from './settings-placeholder.jsx';

const recoveryPath = totp + '/recovery-code';
const loadStatus = () => request(totp);
const loadReplacement = () => request(recoveryPath);

export function AuthenticatorSettings() {
  const { t } = useTranslation();
  const showSuccess = useSettingsToast();
  const status = useSettingsRequest(loadStatus);
  const action = useAction();
  const [updatedEnabled, setEnabled] = useState(null);
  const [flow, setFlow] = useState(null);
  const [updatedCode, setCode] = useState();
  const [codeVisible, setCodeVisible] = useState(false);
  const [readingCode, setReadingCode] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const disableCodeInput = useRef(null);
  const enabled = updatedEnabled ?? status.data?.totpEnabled;
  const showReplacement = enabled === true && updatedEnabled === null && window.location.hash === '#replacement-code';
  const recovery = useSettingsRequest(loadReplacement, showReplacement);
  const needsReplacement = showReplacement && !recovery.data;
  const codeLoading = readingCode || (needsReplacement && !recovery.error);
  const replacement = showReplacement && recovery.data?.recoveryCode;
  const code = updatedCode === undefined ? replacement : updatedCode;

  useEffect(() => {
    if (replacement) document.getElementById('replacement-code')?.scrollIntoView();
  }, [replacement]);

  async function toggleCode() {
    if (codeVisible || code) {
      setCodeVisible(!codeVisible);
      return;
    }
    setReadingCode(true);
    try {
      await action.run(async () => {
        setCode((await request(recoveryPath)).recoveryCode);
        setCodeVisible(true);
      });
    } finally {
      setReadingCode(false);
    }
  }

  function cancelDisable() {
    action.clearMessage();
    setDisabling(false);
  }

  function authorizeChange({ currentPassword }) {
    if (action.busy) return;
    return action.run(async () => {
      if (disabling === 'replace') {
        setCode((await request(recoveryPath, 'POST', { currentPassword })).recoveryCode);
        setDisabling(false);
        setCodeVisible(false);
        showSuccess('recoveryReplaced');
        return;
      }
      await request(totp + '/disable', 'POST', { currentPassword });
      setEnabled(false);
      setDisabling(false);
      showSuccess('twoStepDisabled');
      setCode(null);
      setCodeVisible(false);
    });
  }

  const caption = t(disabling === 'replace' ? 'replaceCode' : 'disable');
  return <section id="authenticator">
    <div className="setting-row"><div><h3>{t('twoStep')} {status.data && <Tag color={enabled ? 'green' : undefined}>{t(enabled ? 'enabled' : 'disabled')}</Tag>}</h3>
      <p>{t('factorHint')}</p></div>
    {status.data && <Button id={enabled ? 'begin-disable-totp' : 'setup-totp'} disabled={action.busy} onClick={() => {
      action.clearMessage();
      if (enabled) setDisabling('disable');
      else action.run(async () => setFlow(await request(totp + '/setup', 'POST', {})));
    }}>{t(enabled ? 'disableShort' : 'enableShort')}</Button>}
    </div>
    {status.error ? <SettingsLoadError {...status} /> : !status.data && <SettingsPlaceholder />}
    {flow && <Modal open size="xs" onClose={action.busy ? undefined : () => setFlow(null)}>
      <Modal.Header><Modal.Title>{t('setup')}</Modal.Title></Modal.Header>
      <Modal.Body><form id="confirm-totp" method="post" onSubmit={onForm(({ totpCode }) => action.run(async () => {
        const { recoveryCode } = await request(totp + '/confirm', 'POST', { flowId: flow.flowId, totpCode });
        setEnabled(true);
        setCode(recoveryCode);
        setCodeVisible(false);
        setFlow(null);
        showSuccess('twoStepEnabled');
      }))}>
        <p>{t('setupHint')}</p>
        <div className="field">
          <QRCodeSVG value={flow.otpauthUri} size={192} level="M" marginSize={4} title={t('setupQrCode')}
            style={{ maxWidth: '100%', height: 'auto' }} />
          <label htmlFor="totp-secret">{t('secret')}</label>
          <output id="totp-secret" className="secret">{new URL(flow.otpauthUri).searchParams.get('secret')}</output>
        </div>
        <TotpField autoFocus />
        <HStack wrap><Submit busy={action.busy}>{t('confirm')}</Submit>
          <Button appearance="subtle" disabled={action.busy} onClick={() => setFlow(null)}>{t('cancel')}</Button></HStack>
        <Feedback message={action.message} /></form></Modal.Body></Modal>}
    {enabled && <>
      <div id="replacement-code" className="recovery">
        <h3>{t('recoveryCode')}</h3><p id="recovery-hint">{t('recoveryHint')}</p>
        <>{replacement && updatedCode === undefined && <p id="recovery-rotated">{t('rotated')}</p>}</>
        <HStack className="key-actions" spacing="0.625rem"><div className="key-field">
          <Input id="recovery-code" type={codeVisible ? 'text' : 'password'} value={code || ''}
            placeholder={code ? undefined : '••••••••'} aria-label={t('recoveryCode')}
            aria-describedby="recovery-hint" autoComplete="off" readOnly />
          <RevealKey visible={codeVisible} label={t(codeVisible ? 'hideCode' : 'viewCode')} id="toggle-recovery-code" type="button" disabled={action.busy || needsReplacement}
            loading={codeLoading} aria-busy={codeLoading} aria-controls="recovery-code" onClick={toggleCode} />
        </div>
        <CopyKey id="copy-recovery-code" value={code} load={async () => (await request(recoveryPath)).recoveryCode}
          action={action} disabled={action.busy || needsReplacement} />
        <Button id="replace-recovery-code" disabled={action.busy || needsReplacement} onClick={() => {
          action.clearMessage();
          setDisabling('replace');
        }}>{t('replaceCode')}</Button>
        </HStack>
        {needsReplacement && recovery.error && <SettingsLoadError {...recovery} />}
      </div>
    </>}
    {disabling && <Modal open size="xs" backdrop="static"
      onClose={action.busy ? undefined : cancelDisable} onEntered={() => disableCodeInput.current?.focus()}>
      <Modal.Header closeButton={false}><Modal.Title>{caption}</Modal.Title></Modal.Header>
      <form id="disable-totp" method="post" onSubmit={onForm(authorizeChange)}>
        <Modal.Body>
          <Field name="currentPassword" label={t('currentPassword')} type="password" autoComplete="current-password" ref={disableCodeInput} readOnly={action.busy} />
          <Feedback message={action.message} />
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" disabled={action.busy} onClick={cancelDisable}>{t('cancel')}</Button>
          <Button type="submit" appearance="primary" color="red" disabled={action.busy} loading={action.busy}>{caption}</Button>
        </Modal.Footer>
      </form>
    </Modal>}
    {!flow && !disabling && <Feedback message={action.message} />}
  </section>;
}
