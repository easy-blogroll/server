'use strict';

import React, { useEffect, useRef } from 'react';
import { Dropdown } from 'rsuite';
import { useTranslation } from 'react-i18next';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faGripVertical } from '@fortawesome/free-solid-svg-icons';
// The portal tests load this entry point directly under Node ESM, which cannot resolve directory imports.
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/dist/cjs/entry-point/element/adapter.js';

export function moveSites(items, selected, source, target, edge) {
  const moving = new Set(selected.includes(source) ? selected : [source]);
  if (moving.has(target)) return items;
  const rest = items.filter(site => !moving.has(site.id));
  const index = rest.findIndex(site => site.id === target);
  if (index < 0) return items;
  rest.splice(index + Number(edge === 'after'), 0, ...items.filter(site => moving.has(site.id)));
  return rest;
}

export function SiteOrder({ site, items, selected, busy, onMove }) {
  const { t } = useTranslation();
  const container = useRef(null);
  const { id, siteName } = site;
  const group = selected.includes(id) ? selected : [id];
  const inGroup = item => group.includes(item.id);
  const first = items.findIndex(inGroup);
  const last = items.findLastIndex(inGroup);
  const gaps = last - first + 1 > group.length;
  const up = items[first - 1] ?? (gaps && items.find(item => !inGroup(item)));
  const down = items[last + 1] ?? (gaps && items.findLast(item => !inGroup(item)));

  useEffect(() => {
    if (busy) return;
    const row = container.current.closest('tr');
    const handle = container.current.querySelector('button');
    const stopDrag = draggable({
      element: handle,
      getInitialData: () => ({ id }),
    });
    function clear() {
      delete row.dataset.insert;
    }
    function indicate({ self }) {
      row.dataset.insert = self.data.edge;
    }
    const stopDrop = dropTargetForElements({
      element: row,
      canDrop: ({ source }) => source.data.id !== id && !(selected.includes(source.data.id) && selected.includes(id)),
      getData({ input }) {
        const { top, height } = row.getBoundingClientRect();
        return { edge: input.clientY < top + height / 2 ? 'before' : 'after' };
      },
      onDragEnter: indicate,
      onDrag: indicate,
      onDragLeave: clear,
      onDrop({ source, self }) {
        clear();
        onMove(source.data.id, id, self.data.edge);
      },
    });
    return () => { clear(); stopDrop(); stopDrag(); };
  }, [busy, id, selected, onMove]);

  function move(direction) {
    if (busy) return;
    if (direction === 'up' && up) onMove(id, up.id, 'before');
    if (direction === 'down' && down) onMove(id, down.id, 'after');
  }

  function onKey(event) {
    if (!event.target.matches('button') || event.target.getAttribute('aria-expanded') === 'true') return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) move(event.key === 'ArrowUp' ? 'up' : 'down');
  }

  const label = t(group.length > 1 ? 'moveGroup' : 'moveSite', { name: siteName, count: group.length });
  return <div id={'move-site-' + id} className="site-order" ref={container} title={label} onKeyDownCapture={onKey}>
    <Dropdown noCaret appearance="subtle" aria-label={label} disabled={busy}
      title={<FontAwesomeIcon icon={faGripVertical} />} onSelect={move}>
      <Dropdown.Item eventKey="up" disabled={!up}>{t('moveUp')}</Dropdown.Item>
      <Dropdown.Item eventKey="down" disabled={!down}>{t('moveDown')}</Dropdown.Item>
    </Dropdown>
  </div>;
}
