'use strict';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { PasswordSettings } from '../components/settings/password-settings.jsx';
import { BuildSecretSettings } from '../components/settings/build-secret-settings.jsx';
import { AuthenticatorSettings } from '../components/settings/authenticator-settings.jsx';
import { PasskeySettings } from '../components/settings/passkey-settings.jsx';

export function Settings({ children }) {
  const { t } = useTranslation();
  return <main className="settings-page"><h1>{t('account')}</h1>
    <h2>{t('buildSecret')}</h2><BuildSecretSettings />
    <h2>{t('blogDeployment')}</h2>{children}
    <h2>{t('security')}</h2><article><PasswordSettings /><AuthenticatorSettings /><PasskeySettings /></article>
  </main>;
}
