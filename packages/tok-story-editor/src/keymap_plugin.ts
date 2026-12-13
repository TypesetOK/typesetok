import { baseKeymap, toggleMark } from 'prosemirror-commands';
import { undo, redo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { Command, EditorState, Plugin, PluginKey, Transaction } from 'prosemirror-state';
import { goToNextCell, isInTable } from 'prosemirror-tables';
import { storySchema } from './schema.js';
import { ParagraphStylePatch } from './types.js';

export const bilingualKeymapPluginKey = new PluginKey('tokBilingualKeymap');

export const clearFormattingCommand: Command = (
  state: EditorState,
  dispatch?: (tr: Transaction) => void
): boolean => {
  const { from, to, empty } = state.selection;
  if (empty) {
    if (dispatch) {
      dispatch(state.tr.setStoredMarks([]));
    }
    return true;
  }

  let tr = state.tr;
  let removed = false;
  for (const markName of Object.keys(state.schema.marks)) {
    const markType = state.schema.marks[markName];
    if (state.doc.rangeHasMark(from, to, markType)) {
      tr = tr.removeMark(from, to, markType);
      removed = true;
    }
  }

  if (removed && dispatch) {
    dispatch(tr);
  }
  return removed;
};

export function adjustParagraphIndentCommand(deltaPt: number): Command {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const { from, to } = state.selection;
    const tr = state.tr;
    let changed = false;

    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === 'paragraph') {
        const patch = (node.attrs.patch as ParagraphStylePatch | null) || {};
        const current = patch.firstLineIndentPt ?? 0;
        const nextIndent = Math.max(0, Math.round((current + deltaPt) * 100) / 100);
        if (nextIndent !== current) {
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            patch: { ...patch, firstLineIndentPt: nextIndent }
          });
          changed = true;
        }
        return false;
      }
      return true;
    });

    if (changed && dispatch) {
      dispatch(tr);
    }
    return changed;
  };
}

export function createKeymapPlugins(): Plugin[] {
  const bilingualShortcuts = new Plugin({
    key: bilingualKeymapPluginKey,
    props: {
      handleKeyDown(view, e: KeyboardEvent) {
        const isCtrlOrCmd = e.ctrlKey || e.metaKey;

        if (isCtrlOrCmd && !e.altKey) {
          const code = e.code;
          const key = e.key.toLowerCase();

          if (code === 'KeyZ' || key === 'z' || key === 'ז') {
            e.preventDefault();
            return e.shiftKey ? redo(view.state, view.dispatch) : undo(view.state, view.dispatch);
          }

          if (code === 'KeyY' || key === 'y' || key === 'ט') {
            e.preventDefault();
            return redo(view.state, view.dispatch);
          }

          if (code === 'KeyB' || key === 'b' || key === 'נ') {
            e.preventDefault();
            return toggleMark(storySchema.marks.strong)(view.state, view.dispatch);
          }

          if (code === 'KeyI' || key === 'i' || key === 'ן') {
            e.preventDefault();
            e.stopPropagation();
            return toggleMark(storySchema.marks.em)(view.state, view.dispatch);
          }

          if (code === 'KeyU' || key === 'u' || key === 'ו') {
            e.preventDefault();
            return toggleMark(storySchema.marks.underline)(view.state, view.dispatch);
          }

          if (code === 'Backslash' || key === '\\') {
            e.preventDefault();
            return clearFormattingCommand(view.state, view.dispatch);
          }
        }

        if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (isInTable(view.state)) {
            return goToNextCell(e.shiftKey ? -1 : 1)(view.state, view.dispatch);
          }
          const delta = e.shiftKey ? -14.17 : 14.17;
          adjustParagraphIndentCommand(delta)(view.state, view.dispatch);
          return true;
        }

        return false;
      }
    }
  });

  return [bilingualShortcuts, keymap(baseKeymap)];
}
