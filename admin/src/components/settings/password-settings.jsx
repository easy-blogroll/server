'use strict';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'rsuite';

export function PasswordSettings() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <div className="setting-row"><div><h3>{t('password')}</h3><p>{t('passwordUse')}</p></div>
    <Button onClick={() => setOpen(true)}>{t('changePassword')}</Button>
    <Modal open={open} size="xs" onClose={() => setOpen(false)}>
      <Modal.Header><Modal.Title>{t('changePassword')}</Modal.Title></Modal.Header>
      <Modal.Body>{t('platformPassword')}</Modal.Body>
      <Modal.Footer><Button onClick={() => setOpen(false)}>{t('close')}</Button></Modal.Footer>
    </Modal></div>;
}
