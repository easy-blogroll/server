'use strict';

import React, { useEffect, useRef, useState } from 'react';
import { Button, HStack, Message, SelectPicker, Text, Toggle, VisuallyHidden } from 'rsuite';
import { useTranslation } from 'react-i18next';
import { channels, fieldError } from '../../../../core/notifications/channels.js';
import { notifications, request } from '../../api/client.js';
import { useAction } from '../../hooks/use-action.js';
import { useSettingsToast } from '../../hooks/use-settings-toast.jsx';
import { formatRequestError } from '../../i18n/request-error.js';
import { Feedback, Field } from '../forms.jsx';
import { SettingsLoadError, SettingsPlaceholder } from './settings-placeholder.jsx';

const labels = { url: 'barkUrl', webhookUrl: 'webhookUrl', secret: 'dingSecret', botToken: 'botToken', chatId: 'chatId' };

export function NotificationWarning({ data, settingsPage, navigate }) {
  const { t } = useTranslation();
  if (!data?.enabled || !(data.issue || data.lastErrorCode)) return null;
  return <div className="notification-warning">
    <Message type="warning" role="alert">
      {data.issue ? t(data.issue) : t('notificationFailure', { reason: formatRequestError(t, { code: data.lastErrorCode }) })}
      {' '}<a href={settingsPage ? '#notification-settings' : '/admin/settings'} onClick={settingsPage ? undefined : navigate}>
        {t('checkNotifications')}
      </a>
    </Message>
  </div>;
}

function NotificationForm({ saved, refresh }) {
  const { t, i18n } = useTranslation();
  const toast = useSettingsToast();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const action = useAction();
  const [testing, setTesting] = useState(false);
  const [enabled, setEnabled] = useState(saved.enabled);
  const [channel, setChannel] = useState(saved.channel);
  const [params, setParams] = useState(saved.params);
  const locale = i18n.resolvedLanguage;
  const fields = channels[channel]?.fields || [];
  const valid = channel && fields.every(field => !fieldError(field, params[field]));
  const dirty = enabled !== saved.enabled || (enabled && (channel !== saved.channel || locale !== saved.locale
    || fields.some(field => (params[field] || '').trim() !== (saved.params[field] || ''))));
  const upgrade = saved.issue === 'NOTIFICATION_UPGRADE';

  function selectChannel(value) {
    action.clearMessage();
    setChannel(value);
    setParams(value === saved.channel ? saved.params : {});
  }

  function save(event) {
    event.preventDefault();
    if (!dirty || action.busy || (enabled && (!valid || upgrade))) return;
    action.run(async () => {
      await request(notifications, 'PATCH', enabled ? { enabled, channel, params, locale } : { enabled });
      if (!active.current) return;
      toast('notificationsSaved');
      refresh();
    });
  }

  function sendTest() {
    setTesting(true);
    action.run(async () => {
      const result = await request(notifications + '/test', 'POST', { channel, params, locale });
      if (!active.current) return;
      if (result?.warning) toast('NOTIFICATION_CLEAR_FAILED', 'warning');
      else toast(dirty ? 'notificationTestDraft' : 'notificationTestSent');
      if (!dirty && saved.lastErrorCode) refresh();
    }).finally(() => setTesting(false));
  }

  return <form onSubmit={save} noValidate method="post">
    <div className="setting-row">
      <div><h3>{t('notifyOnRequest')}</h3><p>{t('notificationsHint')}</p></div>
      <Toggle id="notifications-enabled" label={<VisuallyHidden>{t('notifyOnRequest')}</VisuallyHidden>} checked={enabled} disabled={action.busy}
        onChange={checked => { setEnabled(checked); selectChannel(saved.channel); }} />
    </div>
    {enabled && <div className="notification-fields">
      {saved.issue && <Message type="error" role="alert">{t(saved.issue)}</Message>}
      {!saved.issue && saved.lastErrorCode && <Message type="warning" role="alert">
        {t('notificationFailure', { reason: formatRequestError(t, { code: saved.lastErrorCode }) })}
      </Message>}
      <div className="field">
        <label id="channel-label" htmlFor="notification-channel">{t('notificationChannel')}</label>
        <SelectPicker id="notification-channel" aria-labelledby="channel-label" block searchable={false} cleanable={false}
          value={channel} onChange={value => { if (value !== channel) selectChannel(value); }} disabled={action.busy || upgrade} placeholder={t('chooseChannel')}
          data={Object.keys(channels).map(value => ({ value, label: t(value) }))} />
      </div>
      {fields.map(field => {
        const value = params[field] || '';
        const error = value && fieldError(field, value);
        const http = ['url', 'webhookUrl'].includes(field) && /^http:\/\//i.test(value.trim());
        return <Field key={field} id={'notification-' + field} name={field} label={t(labels[field])}
          required={field !== 'secret'} autoComplete="off" spellCheck={false} autoCapitalize="none"
          value={value} disabled={action.busy || upgrade} aria-invalid={Boolean(error)}
          onChange={next => { action.clearMessage(); setParams({ ...params, [field]: next }); }}
          hint={error ? t(error) : http ? t('notificationHttp') : field === 'secret' ? t('dingSecretHint') : undefined} />;
      })}
    </div>}
    <Feedback message={action.message} />
    {(enabled || dirty) && <HStack className="notification-actions" wrap>
      {dirty && <Text size="sm" muted>{t('notificationPending')}</Text>}
      {enabled && <Button id="test-notifications" type="button" loading={testing}
        disabled={!valid || action.busy || upgrade} onClick={sendTest}>{t('sendTest')}</Button>}
      <Button id="save-notifications" type="submit" appearance="primary" loading={action.busy && !testing}
        disabled={!dirty || (enabled && (!valid || upgrade)) || action.busy}>{t('save')}</Button>
    </HStack>}
  </form>;
}

export function NotificationSettings({ state }) {
  return <article id="notification-settings">
    {state.error ? <SettingsLoadError error={state.error} retry={state.retry} />
      : state.data?.params ? <NotificationForm saved={state.data} refresh={state.retry} /> : <SettingsPlaceholder />}
  </article>;
}
