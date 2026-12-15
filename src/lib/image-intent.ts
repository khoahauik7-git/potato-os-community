/**
 * Shared client + server detector for direct & follow-up image generation requests in chat.
 * Uses Unicode-safe boundaries (never relies on ASCII `\b` after accented Vietnamese letters).
 */

export interface SimpleHistoryTurn {
  role: string;
  content: string;
}

export interface ResolvedImageIntent {
  shouldGenerate: boolean;
  prompt: string;
  isFollowUp: boolean;
}

export function isImageGenerationRequest(rawText: string): boolean {
  const text = (rawText || "").trim().toLowerCase();
  if (!text || text.length > 500) return false;

  // Exclude meta / SEO / analysis requests about images
  if (
    /(?:^|[\s,.!?])(viết\s+prompt|gợi\s+ý\s+prompt|cách\s+tạo\s+ảnh|hướng\s+dẫn\s+tạo\s+ảnh|ảnh\s+thiếu\s+alt|tối\s+ưu\s+ảnh|nén\s+ảnh|xóa\s+ảnh|phân\s+tích\s+ảnh|chấm\s+điểm)(?=$|[\s,.!?;:])/i.test(
      text
    )
  ) {
    return false;
  }

  // Vietnamese direct image generation patterns (Unicode-safe boundaries; also tolerates natural/typo forms like "tạo cho ảnh...", "tạo cho a ảnh...", "tạo cho mình ảnh...")
  const viPattern =
    /(?:^|[\s,.!?])(tạo|vẽ|làm|sinh|thiết\s*kế|render|dựng|xuất)(?:\s+(?:cho\s+anh|cho\s+a|cho\s+chị|cho\s+em|cho\s+mình|cho\s+tôi|cho|giúp\s+anh|giúp\s+a|giùm\s+anh|giùm\s+a|hộ\s+anh|hộ\s+a|giúp|giùm|hộ|ra|ngay|luôn|thử|lại|thêm|một|1|vài|bức|tấm|cái|chiếc)){0,6}\s+(?:ảnh|hình\s*ảnh|bức\s*ảnh|tấm\s*ảnh|bức\s*hình|tấm\s*hình|hình\s*vẽ|hình\s*minh\s*họa|hình\s*nền|poster|banner|logo|illustration|artwork|tranh)(?=$|[\s,.!?;:)"'…])/i;

  const viDrawDirect =
    /^(?:hãy\s+)?vẽ(?:\s+(?:cho\s+anh|cho\s+a|cho\s+chị|cho\s+em|cho\s+mình|cho\s+tôi|cho|giúp\s+anh|giùm|lại))?\s+(?:một|1|chiếc|con|cảnh|khung\s*cảnh|quán|phòng|xe|người|biển|hồ|nhà)/i;

  // English image generation patterns
  const enPattern =
    /\b(generate|create|draw|render|make|design)\s+(?:me\s+)?(?:an?\s+)?(image|picture|photo|illustration|poster|banner|logo|artwork|wallpaper)\b/i;

  return viPattern.test(text) || viDrawDirect.test(text) || enPattern.test(text);
}

/**
 * Detects follow-up messages complaining that an image did not appear or asking to regenerate/show it.
 */
export function isImageFollowUpRequest(rawText: string): boolean {
  const text = (rawText || "").trim().toLowerCase();
  if (!text || text.length > 260) return false;

  // NEVER treat complaints about Zalo sending / attached files / "why did you..." as an image-generation follow-up!
  if (
    /(?:đính\s*kèm|lấy\s+tin\s+cũ|gửi\s+nhầm|sao\s+(?:em|e|bot)\s+lại|tại\s+sao|vào\s+nhóm|nhóm\s+|zalo|(?:anh|a|em|tôi|mình)\s+gửi\s+(?:ảnh|hình|file|tệp))/i.test(
      text
    )
  ) {
    return false;
  }

  return /(đâu\s*ảnh\s*đâu|ảnh\s*đâu|hình\s*đâu|đâu\s*hình\s*đâu|không\s*thấy\s*(?:ảnh|hình)|chưa\s*thấy\s*(?:ảnh|hình)|chưa\s*hiện\s*(?:ảnh|hình)|(?:ảnh|hình)\s*(?:không|chưa)\s*hiện|không\s*có\s*(?:ảnh|hình)|trả\s*(?:lại\s*)?(?:ảnh|hình)|gửi\s+lại\s+(?:ảnh|hình)|gửi\s+(?:ảnh|hình)\s+(?:cho\s+anh|cho\s+mình|đi|đây)|hiện\s*(?:ảnh|hình)\s*lên|tạo\s*lại\s*(?:ảnh|hình|đi)|vẽ\s*lại(?:\s+(?:ảnh|hình|đi|cho\s+anh))?|làm\s*lại\s*(?:ảnh|hình)|tạo\s*(?:ảnh|hình)\s*khác|đổi\s*(?:ảnh|hình)\s*khác|where\s+is\s+the\s+image|no\s+image|show\s+(?:the\s+)?image|regenerate(?:\s+image)?)/i.test(
    text
  );
}

/**
 * Resolves whether the current chat turn should invoke real image generation,
 * including follow-up turns like "đâu ảnh đâu" or "vẽ lại đi" after an earlier image request.
 */
export function resolveImageGenerationIntent(
  userMessage: string,
  history: SimpleHistoryTurn[] = []
): ResolvedImageIntent {
  const current = (userMessage || "").trim();
  if (!current) {
    return { shouldGenerate: false, prompt: "", isFollowUp: false };
  }

  if (isImageGenerationRequest(current)) {
    return { shouldGenerate: true, prompt: current, isFollowUp: false };
  }

  if (isImageFollowUpRequest(current) && history.length > 0) {
    const recent = history.slice(-4);
    // Look backwards for the most recent user prompt that asked for an image
    for (let i = recent.length - 1; i >= 0; i--) {
      const msg = recent[i];
      if (msg.role === "user" && isImageGenerationRequest(msg.content)) {
        const isPureComplaint =
          /^(?:đâu\s*ảnh\s*đâu|ảnh\s*đâu|hình\s*đâu|đâu\s*hình\s*đâu|không\s*thấy\s*(?:ảnh|hình)|chưa\s*thấy\s*(?:ảnh|hình)|chưa\s*hiện\s*(?:ảnh|hình)|không\s*có\s*(?:ảnh|hình)|gửi\s*(?:lại\s*)?(?:ảnh|hình)(?:\s*đi)?|tạo\s*lại(?:\s*đi)?|vẽ\s*lại(?:\s*đi)?)[.!?…\s]*$/i.test(
            current
          );
        const prompt = isPureComplaint
          ? msg.content.trim()
          : `${msg.content.trim()}\nYêu cầu điều chỉnh thêm: ${current}`;
        return { shouldGenerate: true, prompt, isFollowUp: true };
      }
    }

    // Fallback: if an assistant recently claimed "Ảnh ... của anh đây" without an actual image
    for (let i = recent.length - 1; i >= 0; i--) {
      const msg = recent[i];
      if (
        msg.role === "assistant" &&
        !/!\[[^\]]*\]\([^)]+\)/.test(msg.content) &&
        /(ảnh|hình)\s+.{3,100}\s+(của\s+anh|đây\s+ạ|đã\s+đính\s+kèm)/i.test(
          msg.content
        )
      ) {
        const cleaned = msg.content
          .replace(/em\s+xin\s+lỗi.*$/i, "")
          .replace(/của\s+anh\s+đây\s+ạ\.?/gi, "")
          .trim();
        if (cleaned.length >= 6) {
          return { shouldGenerate: true, prompt: cleaned, isFollowUp: true };
        }
      }
    }
  }

  return { shouldGenerate: false, prompt: "", isFollowUp: false };
}
