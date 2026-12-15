import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import type { CharacterCard, RegexScript } from '../types/tavern';
import { applyRegexScripts } from '../lib/regexEngine';
import { substituteMacros, type MacroContext } from '../lib/macros';

interface GreetingPickerModalProps {
  card: CharacterCard;
  greetings: string[];
  userName: string;
  userPersona: string;
  globalVariables: Record<string, unknown>;
  extraRegexScripts: RegexScript[];
  mode: 'import' | 'new-chat';
  onConfirm: (selectedIndex: number) => void;
  onCancel: () => void;
}

function buildGreetingPreviewText(
  raw: string,
  card: CharacterCard,
  extraRegexScripts: RegexScript[],
  macroCtx: MacroContext
): string {
  const mergedScripts = [...extraRegexScripts, ...(card.regex_scripts || [])];
  const afterRegex = applyRegexScripts(raw, mergedScripts, {
    placement: 2,
    mode: 'display',
    depth: 0,
    macroCtx,
  });
  const afterMacro = substituteMacros(afterRegex, macroCtx);
  const stripped = afterMacro
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (stripped) return stripped;
  return substituteMacros(raw, macroCtx).trim() || '(空白开场白)';
}

export function GreetingPickerModal({
  card,
  greetings,
  userName,
  userPersona,
  globalVariables,
  extraRegexScripts,
  mode,
  onConfirm,
  onCancel,
}: GreetingPickerModalProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({});

  const previews = useMemo(() => {
    const macroCtx: MacroContext = {
      userName,
      charName: card.name,
      userPersona,
      chatVariables: {},
      globalVariables,
    };
    return greetings.map((g) =>
      buildGreetingPreviewText(g, card, extraRegexScripts, macroCtx)
    );
  }, [greetings, card, extraRegexScripts, userName, userPersona, globalVariables]);

  const toggleExpand = (idx: number) => {
    setExpandedMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[2px] sm:p-4">
      <div className="flex max-h-[84vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E4E2DC] bg-[#FAF9F6] shadow-2xl">
        {/* 顶部栏 */}
        <div className="flex items-center justify-between border-b border-[#E6E4DE] bg-white px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onCancel}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#71717A] transition hover:bg-[#F3F2EE] hover:text-[#18181B]"
            title={mode === 'import' ? '使用默认开场白' : '取消新建'}
          >
            <X className="h-4 w-4" />
          </button>

          <div className="text-center">
            <h2 className="text-sm font-semibold text-[#18181B]">开场白</h2>
          </div>

          <button
            type="button"
            onClick={() => onConfirm(selectedIdx)}
            className="rounded-xl border border-[#D5D1C8] bg-transparent px-3.5 py-1.5 text-xs font-semibold text-[#18181B] transition hover:bg-[#EFECE6]"
          >
            确定
          </button>
        </div>

        {/* 角色名条 */}
        <div className="flex items-center justify-center gap-2 border-b border-[#ECEAE4] bg-[#FAF9F6] px-4 py-2.5">
          {card.avatarDataUrl ? (
            <img
              src={card.avatarDataUrl}
              alt={card.name}
              className="h-6 w-6 rounded-full border border-[#E4E2DC] object-cover"
            />
          ) : (
            <div className="flex h-6 w-6 items-center justify-center rounded-full border border-[#E4E2DC] bg-[#EAE6DD] text-[11px] font-semibold text-[#18181B]">
              {card.name.slice(0, 1)}
            </div>
          )}
          <span className="text-xs font-semibold text-[#18181B]">{card.name}</span>
          <span className="text-[11px] text-[#71717A]">· 共 {greetings.length} 个开场白</span>
        </div>

        {/* 开场白选项列表 */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-4 sm:p-5">
          {previews.map((preview, idx) => {
            const isSelected = idx === selectedIdx;
            const isExpanded = !!expandedMap[idx];
            return (
              <div
                key={idx}
                onClick={() => setSelectedIdx(idx)}
                className={`cursor-pointer rounded-2xl border p-3.5 transition ${
                  isSelected
                    ? 'border-[#A1A1AA] bg-[#F2F0EA] shadow-xs'
                    : 'border-[#E6E4DE] bg-white hover:border-[#D5D1C8] hover:bg-[#F8F7F3]'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {card.avatarDataUrl ? (
                      <img
                        src={card.avatarDataUrl}
                        alt={card.name}
                        className="h-6 w-6 rounded-full border border-[#E4E2DC] object-cover"
                      />
                    ) : (
                      <div className="flex h-6 w-6 items-center justify-center rounded-full border border-[#E4E2DC] bg-[#EAE6DD] text-[10px] font-semibold text-[#18181B]">
                        {card.name.slice(0, 1)}
                      </div>
                    )}
                    <span className="text-xs font-semibold text-[#18181B]">{card.name}</span>
                    <span className="rounded-md border border-[#E4E2DC] bg-[#FAF9F6] px-1.5 py-0.5 text-[10px] text-[#71717A]">
                      {idx === 0 ? '主开场白' : `备选 ${idx}`}
                    </span>
                  </div>

                  {isSelected && (
                    <span className="flex items-center gap-1 rounded-full border border-[#D5D1C8] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#18181B]">
                      <Check className="h-3 w-3" /> 已选择
                    </span>
                  )}
                </div>

                <div
                  className={`text-[13px] leading-relaxed whitespace-pre-line text-[#3F3F46] ${
                    isExpanded ? 'max-h-72 overflow-y-auto pr-1' : 'line-clamp-3'
                  }`}
                >
                  {preview}
                </div>

                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpand(idx);
                    }}
                    className="flex items-center gap-0.5 rounded-lg px-2 py-0.5 text-[11px] text-[#71717A] transition hover:bg-black/5 hover:text-[#18181B]"
                  >
                    {isExpanded ? (
                      <>
                        收起 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        展开全文 <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
