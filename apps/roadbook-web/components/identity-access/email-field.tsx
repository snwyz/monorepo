"use client";

import { ArrowUpLeft, Mail } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { suggestEmailAddresses } from "@/domain/identity-access/email-suggestions";
import fields from "./email-login.module.css";
import styles from "./email-field.module.css";

interface EmailFieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function EmailField({ value, onChange }: EmailFieldProps) {
  const id = useId();
  const menuId = `${id}-suggestions`;
  const control = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [composition, setComposition] = useState<string | null>(null);
  const composing = composition !== null;
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = suggestEmailAddresses(value);
  const open = expanded && suggestions.length > 0;

  // 按抽屉实际可见空间布局，短视口下向上展开，不挤动验证码行。
  useLayoutEffect(() => {
    const anchor = control.current;
    const menu = list.current;
    const panel = anchor?.closest("section");
    if (!open || !anchor || !menu || !panel) return;
    const viewport = window.visualViewport;
    const position = () => {
      const box = anchor.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const above = box.top - Math.max(top, bounds.top) - 14;
      const below = Math.min(bounds.bottom, top + (viewport?.height ?? window.innerHeight)) - box.bottom - 14;
      const flip = below < Math.min(144, menu.scrollHeight) && above > below;
      menu.dataset.above = String(flip);
      menu.style.setProperty("--available", `${Math.max(0, Math.floor(flip ? above : below))}px`);
    };
    position();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(position) : null;
    observer?.observe(panel);
    panel.addEventListener("scroll", position);
    viewport?.addEventListener("resize", position);
    return () => {
      observer?.disconnect();
      panel.removeEventListener("scroll", position);
      viewport?.removeEventListener("resize", position);
    };
  }, [open, suggestions.length]);

  useLayoutEffect(() => {
    const menu = list.current;
    if (!open || !menu) return;
    const option = menu.children[active];
    if (!(option instanceof HTMLElement)) {
      menu.scrollTop = 0;
      return;
    }
    // 只滚动建议列表，避免外层登录表单滚动后反过来改变列表高度。
    const reveal = () => {
      const bottom = option.offsetTop + option.offsetHeight;
      if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
      else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
    };
    reveal();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : null;
    observer?.observe(menu);
    return () => observer?.disconnect();
  }, [active, open, value]);

  function show(visible: boolean) {
    setExpanded(visible);
    setActive(-1);
  }
  function commitEmail(input: string) {
    const address = input.replace(/\p{Script=Han}/gu, "");
    if (address !== value) onChange(address);
    show(true);
  }
  function select(address: string) {
    show(false);
    onChange(address);
  }
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || composing) {
      event.stopPropagation();
      return;
    }
    if (!suggestions.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setExpanded(true);
      const count = suggestions.length;
      setActive(event.key === "ArrowDown" ? (active + 1) % count : active <= 0 ? count - 1 : active - 1);
    } else if (open && event.key === "Enter") {
      event.preventDefault();
      select(suggestions[Math.max(0, active)]);
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      show(false);
    }
  }

  return <div className={fields.field}>
    <label htmlFor={id}>邮箱</label>
    <div className={`${fields.control} ${styles.anchor}`} ref={control}>
      <Mail aria-hidden />
      {/* 先过滤域名中的汉字，避免浏览器在 input 事件前将其转为 Punycode。 */}
      <input id={id} type="text" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-activedescendant={open && active >= 0 ? `${menuId}-${active}` : undefined}
        name="email" maxLength={254} value={composition ?? value} placeholder="you@example.com"
        onChange={event => {
          if (composing) setComposition(event.currentTarget.value);
          else commitEmail(event.currentTarget.value);
        }}
        onFocus={() => show(true)} onClick={() => show(!composing)} onBlur={() => show(false)}
        onCompositionStart={event => { setComposition(event.currentTarget.value); show(false); }}
        onCompositionEnd={event => { setComposition(null); commitEmail(event.currentTarget.value); }}
        onKeyDown={keyDown} />
      {open && <ul ref={list} className={styles.menu} role="listbox" id={menuId} aria-label="邮箱建议"
        onMouseDown={event => event.preventDefault()}>
        {suggestions.map((address, index) => {
          const at = address.indexOf("@");
          return <li key={address} id={`${menuId}-${index}`} role="option" aria-selected={active === index}
            aria-label={address} onClick={() => select(address)}>
            <span className={styles.local}>{address.slice(0, at)}</span><span className={styles.domain}>{address.slice(at)}</span>
            <ArrowUpLeft aria-hidden />
          </li>;
        })}
      </ul>}
    </div>
  </div>;
}
