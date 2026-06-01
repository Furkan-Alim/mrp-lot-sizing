# -*- coding: utf-8 -*-
"""Creates the presentation speaking script as a Word document (English)."""
from docx import Document
from docx.shared import Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH

doc = Document()
style = doc.styles["Normal"]
style.font.name = "Calibri"
style.font.size = Pt(12)

title = doc.add_heading("MRP Lot Sizing Web Application — Presentation Script", 0)
title.alignment = WD_ALIGN_PARAGRAPH.CENTER

doc.add_paragraph("Duration: approximately 2–3 minutes")
doc.add_paragraph("Topic: Material Requirements Planning (MRP) lot-sizing tool for the EKHOLMA product family")
doc.add_paragraph()

sections = [
    (
        "Introduction (≈30 sec)",
        [
            "Hello everyone. In this part of our presentation, I will introduce the web-based MRP lot-sizing application we developed.",
            "This tool brings the same logic we use in our Excel material requirements planning workbook into the browser — "
            "in an interactive and visual way. The goal is to quickly compare component requirements and order timing "
            "under different lot-sizing methods, based on finished-product demand.",
        ],
    ),
    (
        "What does it do? (≈45 sec)",
        [
            "The system covers two main finished products: the beige and green EKHOLMA items. From each bill of materials, "
            "you can select around sixteen components — threads, zippers, fabric parts, and so on.",
            "The user first chooses the main product, then the component to analyze, and then the lot-sizing method.",
            "As in Excel, lot sizing runs on finished-product units; component order quantities are obtained by multiplying "
            "by unit consumption. So values such as 117 finished units and 487.5 meters of thread per unit appear directly in the table.",
        ],
    ),
    (
        "Methods and cost (≈45 sec)",
        [
            "Four methods are supported: Lot-for-Lot, Silver–Meal, Least Unit Cost, and Part Period Balancing — PPB.",
            "Default setup and holding costs match our Excel worksheets for each method; you can change S and H and see the impact immediately.",
            "Total cost follows the same Excel formula: setup cost times the number of orders, plus the sum of ending inventory "
            "each month times unit holding cost.",
            "For PPB, the lot size is chosen where cumulative holding cost is closest to setup cost — for example, with setup 8,000 "
            "and holding 30, a single order may cover January through March instead of only two months.",
        ],
    ),
    (
        "Lead time and table (≈30 sec)",
        [
            "Each component’s lead time is converted from days or months in Excel into planning months.",
            "The table starts earlier in the timeline so orders are shifted back: you can see clearly that January demand "
            "may require a release in June or July, depending on lead time.",
            "The planned order release column labels which months’ demand each order covers, and quantities are rounded up "
            "to whole units because we cannot produce fractional items.",
            "Below that, you can follow the inventory waterfall: beginning stock, release, gross requirement, and ending inventory.",
        ],
    ),
    (
        "Closing (≈20 sec)",
        [
            "In short, this site is a live front end for our Excel MRP workbook: same data, same method logic, faster what-if analysis.",
            "After the presentation, we can run a short live demo — pick a component and PPB and walk through the schedule together.",
            "Thank you for listening.",
        ],
    ),
]

for heading, paragraphs in sections:
    doc.add_heading(heading, level=2)
    for p in paragraphs:
        para = doc.add_paragraph(p)
        para.paragraph_format.space_after = Pt(6)
        para.paragraph_format.line_spacing = 1.15

doc.add_page_break()
doc.add_heading("Presentation Tips", level=2)
tips = [
    "Suggested live demo flow: main product 40572281 or 10572287 → thread component → PPB → review cost summary cards.",
    "Switching between Silver–Meal and PPB highlights the difference (e.g. two-month vs three-month grouping).",
    "A fabric part with long lead time shows how the table extends backward in time.",
    "Before presenting: run python -m http.server 8090 in the mrp-site folder and hard-refresh the browser (Ctrl+F5).",
]
for t in tips:
    doc.add_paragraph(t, style="List Bullet")

out = r"c:\Users\Furkan\OneDrive - ABDULLAH GUL UNIVERSITESI\Desktop\Production_Proje\mrp-site\MRP_Site_Presentation_Script.docx"
doc.save(out)
print("Saved:", out)
