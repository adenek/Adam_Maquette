import React from 'react';
import { ChevronDown, GripVertical } from 'lucide-react';

export default function FloatingPanelHeader({ title, subtitle, collapsed = false, onToggle, dragBindings = {}, ariaLabel = 'panel' }) {
  const { className = '', ...bindings } = dragBindings;
  return <div {...bindings} className={`floating-panel-bar draggable-panel-header ${className}`}>
    <GripVertical className="panel-drag-icon" size={15} aria-hidden="true"/>
    <button type="button" className="panel-title" onClick={onToggle} aria-expanded={!collapsed}>{title}</button>
    {subtitle && <span className="panel-subtitle">{subtitle}</span>}
    <button type="button" data-panel-toggle className="icon-button panel-collapse-toggle" aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${ariaLabel}`} aria-expanded={!collapsed} onClick={onToggle}><ChevronDown size={16}/></button>
  </div>;
}
