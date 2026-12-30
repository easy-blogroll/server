'use strict';

import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Divider } from 'rsuite';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/free-solid-svg-icons';
import { passkey, request } from '../api/client.js';
import { Feedback, Field, onForm, Submit } from '../components/forms.jsx';
import { useAction } from '../hooks/use-action.js';

export function SignIn() {
  const { t } = useTranslation();
  const action = useAction();
  const [factor, setFactor] = useState(null);
  const password = useRef('');
  function switchTo(next) {
    if (!next) password.current = '';
    action.clearMessage();
    setFactor(next);
  }
  async function submit(values) {
    const credential = values.password ?? password.current;
    try {
      const result = await request('/api/v1/login', 'POST', { method: 'password', password: credential, ...values });
      password.current = '';
      window.location.assign(result.recoveryCodeRotated ? '/admin/settings#replacement-code' : '/admin');
    } catch (error) {
      if (error.code !== 'SECOND_FACTOR_REQUIRED') throw error;
      password.current = credential;
      switchTo('totpCode');
    }
  }

  const recovery = factor === 'recoveryCode';
  return <main className="auth-layout"><article>
    <h1>{t(recovery ? 'recoveryLogin' : factor ? 'twoStep' : 'login')}</h1>
    <p>{t(recovery ? 'recoveryIntro' : factor ? 'codeHint' : 'loginDescription')}</p>
    <form id="login-form" method="post" onSubmit={onForm(values => action.run(() => submit(values)))}>
      {factor ? <Field key={factor} name={factor} label={t(factor)} autoFocus
        autoComplete={recovery ? 'off' : 'one-time-code'} spellCheck={false}
        {...(!recovery && { inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6 })} />
        : <Field key="password" name="password" label={t('password')} type="password" autoComplete="current-password" />}
      <Feedback message={action.message} />
      <Submit busy={action.busy} block>{t(factor ? 'verifyLogin' : 'passwordLogin')}</Submit>
    </form>
    {factor ? <div className="factor-actions">
      <Button appearance="link" disabled={action.busy} onClick={() => switchTo(null)}>{t('backLogin')}</Button>
      <Button appearance="link" disabled={action.busy} onClick={() => switchTo(recovery ? 'totpCode' : 'recoveryCode')}>
        {t(recovery ? 'useAuthenticator' : 'useRecovery')}</Button>
    </div> : <><Divider>{t('or')}</Divider>
      <Button id="passkey-login" block disabled={action.busy} onClick={() => action.run(async () => {
        await passkey();
        window.location.assign('/admin');
      })}><FontAwesomeIcon icon={faKey} /> {t('passkeyLogin')}</Button></>}
  </article></main>;
}
