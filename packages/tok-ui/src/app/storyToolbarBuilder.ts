import type { StoryEditor, CharacterFormat, ParagraphStylePatch } from 'tok-story-editor';
import { StoryToolbar, type StoryAlignmentValue, type StoryDirectionValue } from '../components/StoryToolbar';

export interface StoryToolbarDeps {
  getStoryEditor: () => StoryEditor;
  onHistoryChange: (canUndo: boolean, canRedo: boolean) => void;
  onSelectFlow: (flowId: string) => void;
  onManageFlows: () => void;
  onAfterFormatChange: () => void;
  onApplyQuickFormatting: (charFmt: CharacterFormat, patch: ParagraphStylePatch) => void;
  onToggleFindReplace: () => void;
  onOpenCleanupWizard: () => void;
  onStepUiZoom: (deltaPx: number) => void;
  onOpenStatsDialog: () => void;
  onShowOnPage: () => void;
}

export function createStoryToolbar(deps: StoryToolbarDeps): StoryToolbar {
  deps.getStoryEditor().onHistoryChange(deps.onHistoryChange);

  return new StoryToolbar({
    onSelectFlow: deps.onSelectFlow,
    onManageFlows: deps.onManageFlows,
    onToggleFormat: (style) => {
      deps.getStoryEditor().toggleFormatSelection(style);
      deps.onAfterFormatChange();
    },
    onClearFormat: (clearParagraphPatch) => {
      deps.getStoryEditor().clearFormattingSelection(clearParagraphPatch);
      deps.onAfterFormatChange();
    },
    onSelectFontFamily: (chosenFont) => {
      const editor = deps.getStoryEditor();
      const sel = editor?.getStorySelection();
      if (sel) {
        if (!sel.isCollapsed) {
          editor.formatSelection({ fontFamily: chosenFont });
        } else {
          editor.setParagraphPatch(sel.paraId, { fontFamily: chosenFont });
        }
        deps.onAfterFormatChange();
      }
    },
    onSelectFontSize: (nextSize) => {
      deps.onApplyQuickFormatting({ fontSizePt: nextSize }, { fontSizePt: nextSize });
    },
    onSelectColor: (color) => {
      const editor = deps.getStoryEditor();
      const sel = editor?.getStorySelection();
      if (!sel) return;
      if (color === null) {
        editor.formatSelection({ color: '' });
        if (sel.isCollapsed) {
          editor.setParagraphPatch(sel.paraId, { color: undefined });
        }
      } else {
        deps.onApplyQuickFormatting({ color }, { color });
        return;
      }
      deps.onAfterFormatChange();
    },
    onSelectAlignment: (alignment: StoryAlignmentValue) => {
      const editor = deps.getStoryEditor();
      const sel = editor.getStorySelection();
      if (sel) {
        editor.setParagraphPatch(sel.paraId, { alignment });
        deps.onAfterFormatChange();
      }
    },
    onToggleCenterLastLine: () => {
      const editor = deps.getStoryEditor();
      const sel = editor.getStorySelection();
      if (!sel) return;
      const p = editor.getParagraph(sel.paraId);
      const nextVal = !Boolean(p?.patch?.centerLastLine);
      editor.setParagraphPatch(sel.paraId, { centerLastLine: nextVal });
      deps.onAfterFormatChange();
    },
    onOutdent: () => {
      const editor = deps.getStoryEditor();
      const sel = editor.getStorySelection();
      if (sel) {
        editor.outdentParagraph(sel.paraId);
        deps.onAfterFormatChange();
      }
    },
    onIndent: () => {
      const editor = deps.getStoryEditor();
      const sel = editor.getStorySelection();
      if (sel) {
        editor.indentParagraph(sel.paraId);
        deps.onAfterFormatChange();
      }
    },
    onToggleDirection: (dir: StoryDirectionValue) => {
      const editor = deps.getStoryEditor();
      const sel = editor.getStorySelection();
      if (sel) {
        editor.setParagraphPatch(sel.paraId, { direction: dir });
        deps.onAfterFormatChange();
      }
    },
    onOpenFindReplace: deps.onToggleFindReplace,
    onOpenCleanupWizard: deps.onOpenCleanupWizard,
    onStepUiZoom: deps.onStepUiZoom,
    onOpenStatsDialog: deps.onOpenStatsDialog,
    onShowOnPage: deps.onShowOnPage,
  });
}
