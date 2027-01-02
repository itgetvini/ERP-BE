import * as XLSX from "xlsx";
import { createLogger } from "../logger";

const log = createLogger("xlsx-filter");

export function filterWorkbookSheets(buffer: Buffer, sheetNames: string[]): Buffer {
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const keep = workbook.SheetNames.filter(name => sheetNames.includes(name));
    log.debug({ requested: sheetNames, workbookSheetNames: workbook.SheetNames, keep }, "Filtered workbook sheets");
    if (keep.length === 0) throw new Error("Không tìm thấy sheet nào khớp để lọc");

    const filtered = XLSX.utils.book_new();
    for (const name of keep) {
        XLSX.utils.book_append_sheet(filtered, workbook.Sheets[name], name);
    }

    const out = XLSX.write(filtered, { type: "buffer", bookType: "xlsx" });
    return Buffer.from(out);
}
