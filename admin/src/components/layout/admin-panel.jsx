'use strict';

import React, { useEffect, useState } from 'react';
import { Button, Modal, Nav } from 'rsuite';
import { useTranslation } from 'react-i18next';
import { DeploymentToast } from '../deployment-toast.jsx';
import { useDeployment } from '../../hooks/use-deployment.js';
import { WebhookSettings } from '../settings/webhook-settings.jsx';
import { NotificationWarning } from '../settings/notification-settings.jsx';
import { useSettingsRequest } from '../../hooks/use-settings-request.js';
import { notifications, request, session } from '../../api/client.js';
import { Feedback } from '../forms.jsx';
import { Sites } from '../../pages/sites.jsx';
import { Settings } from '../../pages/settings.jsx';
import { useAction } from '../../hooks/use-action.js';
import { PortalHeader } from './portal-header.jsx';

const loadNotifications = () => request(notifications);
const loadStatus = () => request(notifications + '/status');

export function AdminPanel({ settingsPage, headerProps }) {
  const { t } = useTranslation();
  const deployment = useDeployment();
  const logout = useAction();
  const notificationState = useSettingsRequest(settingsPage ? loadNotifications : loadStatus);
  const refreshNotifications = notificationState.retry;
  const [importing, setImporting] = useState(false);
  const [moderating, setModerating] = useState(false);

  const [manual, setManual] = useState(false);

  useEffect(() => {
    if (settingsPage) setImporting(false);
  }, [settingsPage]);

  useEffect(() => {
    // Returning through the back-forward cache bypasses the server's page guard.
    const checkRestoredPage = event => {
      if (event.persisted) request(session).then(refreshNotifications).catch(error => {
        if (error.code !== 'UNAUTHENTICATED') window.location.replace(window.location.pathname);
      });
    };
    window.addEventListener('pageshow', checkRestoredPage);
    return () => window.removeEventListener('pageshow', checkRestoredPage);
  }, [refreshNotifications]);

  function navigate(event) {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const path = event.currentTarget.pathname;
    if (path === window.location.pathname) return;
    window.history.pushState(null, '', path);
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    window.scrollTo(0, 0);
  }

  const currentPage = settingsPage ? '/admin/settings' : '/admin';
  const deploymentToast = <DeploymentToast deployment={deployment} />;
  return <>
    <PortalHeader {...headerProps} navigation={<Nav as="nav" aria-label={t('admin')} appearance="subtle" activeKey={currentPage}>
      {[['/admin', 'sites'], ['/admin/settings', 'account']].map(([href, label]) => (
        <Nav.Item key={href} as="a" href={href} eventKey={href} onClick={navigate}
          aria-current={currentPage === href ? 'page' : undefined} aria-selected={undefined}>{t(label)}</Nav.Item>
      ))}
    </Nav>}>
      <Button id="logout" appearance="subtle" disabled={logout.busy} onClick={() => logout.run(async () => {
        await request('/api/v1/logout', 'POST');
        deployment.dismiss();
        window.location.replace('/admin/login');
      })}>{t('logout')}</Button>
    </PortalHeader>
    <Feedback message={logout.message} />
    <NotificationWarning data={notificationState.data} settingsPage={settingsPage} navigate={navigate} />
    {settingsPage ? <>
      <Settings notifications={notificationState}><WebhookSettings deployment={deployment} /></Settings>
      <div className="toast-stack" id="settings-toasts">{deploymentToast}</div>
    </> : <Sites busy={moderating} setBusy={setModerating} importing={importing} onCloseImport={() => setImporting(false)}
      onOpenImport={() => setImporting(true)} onDeploy={() => setManual(true)} deploymentBusy={deployment.busy || deployment.targets.loading}
      onPublishedChange={deployment.offer}>{deploymentToast}</Sites>}
    {manual && <Modal open size="xs" onClose={() => setManual(false)}>
      <Modal.Header><Modal.Title>{t('deployNow')}</Modal.Title></Modal.Header>
      <Modal.Body>{t(deployment.targets.loading ? 'loading' : deployment.targets.error ? 'webhookLoadFailed' : deployment.available ? 'manualDeploy' : 'NO_WEBHOOKS')}</Modal.Body>
      <Modal.Footer>
        <Button autoFocus onClick={() => setManual(false)}>{t('cancel')}</Button>
        {!deployment.targets.loading && (deployment.targets.error ? <Button onClick={() => deployment.refresh()}>{t('retry')}</Button> :
          deployment.available ? <Button appearance="primary" id="confirm-manual-deploy" onClick={() => {
            setManual(false);
            deployment.deploy();
          }}>{t('deployNow')}</Button> : <Button as="a" href="/admin/settings" onClick={event => {
            setManual(false);
            navigate(event);
          }}>{t('account')}</Button>)}
      </Modal.Footer>
    </Modal>}
  </>;
}
