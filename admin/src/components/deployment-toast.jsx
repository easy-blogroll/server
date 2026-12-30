'use strict';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button, HStack, Message, Notification, Text } from 'rsuite';
import { formatRequestError } from '../i18n/request-error.js';

export function DeploymentToast({ deployment }) {
  const { t } = useTranslation();
  const { toast, available, busy, deploy, dismiss } = deployment;
  if (!toast) return null;
  const retry = toast.kind === 'retry';
  const loadError = toast.kind === 'loadError';
  const type = retry || loadError ? 'error' : toast.kind === 'confirm' ? 'info' : 'success';
  return <Notification as="aside" id="deployment-toast" type={type} role="complementary"
    aria-label={t('deployment')} aria-live="polite" header={<HStack justify="space-between" whiteSpace="normal">
      <Text as="h2" weight="semibold">{loadError ? t('webhookLoadFailed') : retry ? t('deployFailed') : toast.kind === 'confirm' ? t('confirmDeploy') : t('deliveryCount', { sent: toast.sent, failed: 0 })}</Text>
      {toast.kind !== 'confirm' && <Button id="dismiss-deploy" appearance="subtle" aria-label={t('dismiss')}
        onClick={dismiss}>×</Button>}
    </HStack>}>
    {toast.previousSuccess && <Message type="success" role="status">{t('deliveryCount', { sent: toast.previousSuccess.sent, failed: 0 })}</Message>}
    {retry && toast.failures && <p>{t('deliveryCount', { sent: toast.sent, failed: toast.failures.length })}</p>}
    {toast.error && <p>{formatRequestError(t, toast.error)}</p>}
    {toast.failures && <ul>{toast.failures.map(target => <li key={target.id}>
      <strong>{target.name}</strong>{' (#' + target.id + ') · '}
      {formatRequestError(t, { code: target.code, status: target.httpStatus })}
    </li>)}</ul>}
    {loadError && <Button onClick={() => deployment.refresh()}>{t('retry')}</Button>}
    {retry && deployment.targets.error && <Button onClick={() => deployment.refresh()}>{t('retry')}</Button>}
    {toast.kind !== 'success' && !loadError && <div className="deployment-options">
      {!retry && <Button id="dismiss-deploy" onClick={dismiss}>{t('deployLater')}</Button>}
      <Button id={retry ? 'retry-deploy' : 'confirm-deploy'} appearance="primary"
        disabled={!available} loading={busy} onClick={() => deploy(retry)}>{retry ? t('retryAll') : t('deployNow')}</Button></div>}
  </Notification>;
}
