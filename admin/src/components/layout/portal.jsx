'use strict';

import React, { useEffect, useState } from 'react';
import { CustomProvider } from 'rsuite';
import { useTranslation } from 'react-i18next';
import { AdminPanel } from './admin-panel.jsx';
import { AdminLanguageProvider } from '../../context/admin-language-provider.jsx';
import { preference } from '../../i18n/locale.js';
import { PortalHeader } from './portal-header.jsx';
import { SignIn } from '../../pages/sign-in.jsx';

export function Portal() {
  return <AdminLanguageProvider><PortalContent /></AdminLanguageProvider>;
}

function PortalContent() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const [chosenTheme, setChosenTheme] = useState(() => preference('theme'));
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = chosenTheme || (systemDark ? 'dark' : 'light');
  const path = window.location.pathname.replace(/\/$/, '');
  useEffect(() => {
    if (chosenTheme) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [chosenTheme]);
  const settingsPage = path === '/admin/settings';
  const signedIn = path !== '/admin/login';
  const title = signedIn ? t(settingsPage ? 'account' : 'sites') + ' · Easy Blogroll' : t('login');
  const [, setNavigation] = useState(0);
  useEffect(() => {
    const update = () => setNavigation(version => version + 1);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
    document.title = title;
  }, [language, theme, title]);

  const headerProps = {
    theme,
    onThemeChange(value) {
      setChosenTheme(value);
      preference('theme', value);
    },
  };
  return <CustomProvider theme={theme}>
    {signedIn ? <AdminPanel settingsPage={settingsPage} headerProps={headerProps} /> : <>
      <PortalHeader {...headerProps} />
      <SignIn />
    </>}
  </CustomProvider>;
}
