"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { cx } from "./utils";

export type SelectMenuOption = {
  label: string;
  value: string;
};

type SelectMenuProps = {
  addAction?: { label: string; onClick: () => void };
  className?: string;
  id: string;
  label: string;
  name: string;
  onValueChange?: (value: string) => void;
  options: SelectMenuOption[];
  value: string;
};

function normalizedValue(options: SelectMenuOption[], value: string) {
  return options.some((option) => option.value === value) ? value : options[0]?.value || "";
}

export function SelectMenu({ addAction, className, id, label, name, onValueChange, options, value }: SelectMenuProps) {
  const generatedId = useId();
  const [open, setOpen] = useState(false);
  const [internalValue, setInternalValue] = useState(() => normalizedValue(options, value));
  const rootRef = useRef<HTMLDivElement>(null);
  const labelId = `${id || generatedId}-label`;
  const listboxId = `${id || generatedId}-listbox`;
  const safeSelectedValue = normalizedValue(options, onValueChange ? value : internalValue);
  const selectedOption = options.find((option) => option.value === safeSelectedValue) || options[0] || { label: "", value: "" };

  const selectValue = (nextValue: string) => {
    if (onValueChange) onValueChange(nextValue);
    else setInternalValue(nextValue);
  };

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        rootRef.current.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const moveSelection = (direction: number) => {
    if (!options.length) return;
    const currentIndex = Math.max(0, options.findIndex((option) => option.value === safeSelectedValue));
    const nextIndex = (currentIndex + direction + options.length) % options.length;
    selectValue(options[nextIndex].value);
    setOpen(true);
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(-1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen((current) => !current);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const option = event.key === "Home" ? options[0] : options.at(-1);
      if (option) selectValue(option.value);
    } else if (event.key === "Tab" && (!addAction || event.shiftKey)) {
      setOpen(false);
    }
  };

  return (
    <div className={cx("ui-select-menu", className)} data-open={open ? "true" : undefined} ref={rootRef}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <input name={name} type="hidden" value={selectedOption.value} />
      <label className="ui-select-label" htmlFor={id} id={labelId}>{label}</label>
      <div className="ui-select-control">
      <button
        role="combobox"
        aria-label={label}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && options.length ? `${listboxId}-${options.indexOf(selectedOption)}` : undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="ui-select-trigger"
        id={id}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleTriggerKeyDown}
        type="button">
        <span className="ui-select-value">{selectedOption.label}</span>
        <ChevronDown aria-hidden="true" size={15} />
      </button>

      {open ? (
        <div className="ui-select-popover">
          <div aria-labelledby={labelId} className="ui-select-list" id={listboxId} role="listbox">
          {options.map((option, index) => {
            const selected = option.value === selectedOption.value;
            return (
              <button
                aria-selected={selected}
                className={cx("ui-select-option", selected && "is-selected")}
                key={option.value}
                id={`${listboxId}-${index}`}
                tabIndex={-1}
                onClick={() => {
                  selectValue(option.value);
                  setOpen(false);
                  rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
                }}
                role="option"
                type="button">
                <span>{option.label}</span>
                {selected ? <Check aria-hidden="true" size={14} /> : null}
              </button>
            );
          })}
          </div>
          {addAction && <button className="ui-select-option ui-select-add" type="button" onClick={() => {
            setOpen(false);
            rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
            addAction.onClick();
          }}><Plus size={14} aria-hidden="true" /> <span>{addAction.label}</span></button>}
        </div>
      ) : null}
      </div>
    </div>
  );
}
