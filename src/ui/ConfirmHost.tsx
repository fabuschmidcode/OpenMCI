// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { showQuestions, type Question } from "../dialogs";
import { Icon } from "./icons";

/** Shows the questions of `ask` in a dialog of OpenMCI instead of a window of the system. One at a time. */
export function ConfirmHost() {
  const [waiting, setWaiting] = useState<Question[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const question = waiting[0];
  useEffect(() => showQuestions(next => setWaiting(list => [...list, next])), []);
  useEffect(() => {
    if (question && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [question?.id]);
  if (!question) return null;
  function answer(yes: boolean) {
    question.answer(yes);
    setWaiting(list => list.slice(1));
  }
  // A warning starts on the harmless answer, so Enter alone never deletes or overwrites anything.
  return <dialog key={question.id} ref={dialog} className="dialog confirm-dialog" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-text"
    onCancel={event => { event.preventDefault(); answer(false); }}>
    <h2 id="confirm-title">{question.warning && <Icon name="alert" size={18} />}{question.title}</h2>
    <div id="confirm-text">{question.message.split(/\n{2,}/).map((part, index) => <p key={index}>{part}</p>)}</div>
    <div className="dialog-actions">
      <button autoFocus={question.warning} onClick={() => answer(false)}>{question.cancel}</button>
      <button autoFocus={!question.warning} className={question.warning ? "danger" : "primary"} onClick={() => answer(true)}>{question.ok}</button>
    </div>
  </dialog>;
}
