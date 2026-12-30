'use strict';

export const siteMessages = {
  en: {
    createdAt: 'Submitted', priorStatus: 'Previous status', purge: 'Delete permanently',
    deleteOne: 'Delete “{{name}}”?', purgeOne: 'Permanently delete “{{name}}”?',
    deleteMany: 'Delete the selected links ({{count}})?', purgeMany: 'Permanently delete the selected links ({{count}})?',
    deleteHint: 'Links stay in Deleted until you restore or permanently delete them. Restoring a link keeps its previous approval status.',
    purgeHint: 'These links cannot be recovered.', purgeResult_one: 'Permanently deleted 1 link.',
    purgeResult_other: 'Permanently deleted {{count}} links.', noDescription: 'No description',
    siteRange: '{{start}} to {{end}} of {{total}}', importHint: 'Paste complete NexT linkgrid or lg blocks. New links are approved automatically.',
    redeploy: 'Redeploy blog',
  },
  'zh-hans': {
    createdAt: '提交时间', priorStatus: '删除前状态', purge: '彻底删除',
    deleteOne: '删除「{{name}}」？', purgeOne: '彻底删除「{{name}}」？',
    deleteMany: '删除选中的 {{count}} 条友链？', purgeMany: '彻底删除选中的 {{count}} 条友链？',
    deleteHint: '友链会一直保留在「已删除」中，直到你恢复或彻底删除。恢复后会保留原来的审批状态。',
    purgeHint: '彻底删除后无法恢复。', purgeResult: '已彻底删除 {{count}} 条友链。', noDescription: '未填写简介',
    siteRange: '第 {{start}} 至 {{end}} 条，共 {{total}} 条', importHint: '粘贴完整的 NexT linkgrid 或 lg 标签块。新增的友链将直接批准。',
    redeploy: '重新部署博客',
  },
  'zh-hant': {
    createdAt: '提交時間', priorStatus: '刪除前狀態', purge: '徹底刪除',
    deleteOne: '刪除「{{name}}」？', purgeOne: '徹底刪除「{{name}}」？',
    deleteMany: '刪除選取的 {{count}} 條友鏈？', purgeMany: '徹底刪除選取的 {{count}} 條友鏈？',
    deleteHint: '友鏈會一直保留在「已刪除」中，直到你還原或徹底刪除。還原後會保留原來的審核狀態。',
    purgeHint: '徹底刪除後無法還原。', purgeResult: '已徹底刪除 {{count}} 條友鏈。', noDescription: '未填寫簡介',
    siteRange: '第 {{start}} 至 {{end}} 條，共 {{total}} 條', importHint: '貼上完整的 NexT linkgrid 或 lg 標籤區塊。新增的友鏈將直接批准。',
    redeploy: '重新部署部落格',
  },
};
