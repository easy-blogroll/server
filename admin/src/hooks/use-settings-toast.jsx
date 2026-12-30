'use strict';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Message, useToaster } from 'rsuite';

export function useSettingsToast() {
  const { t } = useTranslation();
  const toaster = useToaster();

  return (key, type = 'success') => {
    const container = document.getElementById('settings-toasts');
    if (container) toaster.push(<Message closable type={type} role={type === 'success' ? 'status' : 'alert'}>{t(key)}</Message>, {
      duration: 5000,
      placement: 'bottomEnd',
      container,
    });
  };
}
