'use strict';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { BuildSecretSettings } from '../components/settings/build-secret-settings.jsx';
import { AuthenticatorSettings } from '../components/settings/authenticator-settings.jsx';
import { NotificationSettings } from '../components/settings/notification-settings.jsx';
import { PasskeySettings } from '../components/settings/passkey-settings.jsx';

export function Settings({ children, notifications }) {
  const { t } = useTranslation();
  return <main className="settings-page"><h1>{t('account')}</h1>
    <h2>{t('buildSecret')}</h2><BuildSecretSettings />
    <h2>{t('blogDeployment')}</h2>{children}
    <h2>{t('notificationSettings')}</h2><NotificationSettings state={notifications} />
    <h2>{t('security')}</h2><article><AuthenticatorSettings /><PasskeySettings /></article>
  </main>;
}
