import { useState } from 'react';

/**
 * InfoAccordion — single-open accordion for the footer information pages.
 * All sections start collapsed; opening one closes the one before it.
 * Items may carry an optional `group` label, rendered as a heading above
 * the items in that group while the open state stays global to the list.
 *
 * items: [{ id, group?, title, body }] where body is a React node.
 */
export default function InfoAccordion({ items, ariaLabel }) {
  const [openId, setOpenId] = useState(null);
  let lastGroup = null;
  return (
    <div className="ox-info-acc" role="group" aria-label={ariaLabel}>
      {items.map((item) => {
        const open = openId === item.id;
        const groupHeading = item.group && item.group !== lastGroup
          ? <h3 key={`group-${item.group}`} className="ox-info-acc-group">{item.group}</h3>
          : null;
        lastGroup = item.group || lastGroup;
        return (
          <div key={item.id}>
            {groupHeading}
            <div className="ox-info-acc-item">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`info-acc-${item.id}`}
                onClick={() => setOpenId(open ? null : item.id)}
              >
                <span>{item.title}</span>
                <span className="ox-info-acc-chevron" aria-hidden="true">{open ? '−' : '+'}</span>
              </button>
              {open && (
                <div className="ox-info-acc-body" id={`info-acc-${item.id}`}>
                  {item.body}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
