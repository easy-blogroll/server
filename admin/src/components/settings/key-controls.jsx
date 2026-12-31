'use strict';

import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy, faEye, faEyeSlash } from '@fortawesome/free-regular-svg-icons';
import { useTranslation } from 'react-i18next';
import { Button } from 'rsuite';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';

export function RevealKey({ visible, label, ...props }) {
  return <Button appearance="subtle" className="reveal-key" aria-label={label} title={label} {...props}>
    <FontAwesomeIcon icon={visible ? faEyeSlash : faEye} />
  </Button>;
}

export function CopyKey({ value, load, action, ...props }) {
  const { t } = useTranslation();
  const showSuccess = useSettingsToast();

  async function copy() {
    const pending = value ? null : load();
    try {
      const clipboard = navigator.clipboard;
      if (pending && clipboard?.write && typeof ClipboardItem === 'function') {
        // Start the write during the click so Safari keeps the user gesture.
        const text = pending.then(key => new Blob([key], { type: 'text/plain' }));
        await Promise.all([text, clipboard.write([new ClipboardItem({ 'text/plain': text })])]);
      } else {
        const key = value || await pending;
        await clipboard.writeText(key);
      }
    } catch {
      await pending;
      throw Object.assign(new Error(), { code: value ? 'copyManually' : 'showAndCopyManually' });
    }
    showSuccess('copied');
  }

  return <Button disabled={action.busy} onClick={() => action.run(copy)} {...props}>
    <FontAwesomeIcon icon={faCopy} /> {t('copy')}
  </Button>;
}
