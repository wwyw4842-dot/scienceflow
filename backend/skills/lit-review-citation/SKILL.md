---
name: "lit-review-citation"
description: "文献综述、DOI/arXiv/PubMed/Semantic Scholar 检索与 BibTeX 引文核验规范，严禁编造文献与虚假 DOI"
metadata: {"by": "pi", "bot": "write", "at": "2026-12-17T00:00:00+00:00", "run": "builtin", "version": "1"}
---

# 文献综述与引文核验（Literature Review & Citation）

当需要调研研究空白、整理文献矩阵、撰写文献综述或核验参考文献真实性时使用本技能。

## 1. 多源检索与一手核实
- 先用 `search_notes` 检索课题组已有文献笔记，再用 `list_files` 检查工作区是否已有 PDF/BibTeX/Zotero 导出文件。
- 需要补充外部文献时，优先通过已接入的文献 MCP（如 Zotero / arXiv / PubMed / Semantic Scholar / Crossref）或 `run_code` 调用公开 API（Crossref `api.crossref.org/works`、arXiv API、Semantic Scholar API、Europe PMC / PubMed E-utilities）获取**真实元数据**。
- **绝对红线**：严禁凭记忆编造论文标题、作者、年份、卷期页码或 DOI；无法核实出处的论断必须标注 `[待补出处]`。

## 2. 结构化文献矩阵
- 将检索到的核心文献整理为 `literature_matrix.csv` / `.md`，至少包含列：
  `cite_key | authors | year | venue | doi_or_id | research_question | method_data | key_finding | limitation_gap`
- 按“研究脉络/理论视角/方法演进/实证分歧”四条主线归类，避免流水账式逐篇罗列。

## 3. BibTeX 生成与引文一致性检查
- 统一 `cite_key` 命名（如 `AuthorYearKeyword`），通过 Crossref/DOI 接口核对作者拼写、期刊名、年份与页码，输出 `references.bib`。
- 检查正文内每一处引用是否都能在 `references.bib` 中找到对应条目，且无重复 key、无缺失必填字段（`author`, `title`, `year`, `journal/booktitle`）。

## 4. 综述写作与空白提炼
- 在综述结尾用 2–3 条明确归纳现有研究的**方法空白、数据空白或理论分歧**，直接衔接到本课题的研究问题与假设锚点。
- 对照已有研究展开讨论时，明确写出异同点及可能原因（样本区间、度量口径、识别策略差异）。
