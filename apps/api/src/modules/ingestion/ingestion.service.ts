
import { parse } from "csv-parse/sync";
import { AppError } from "../../utils/errors";


export const ingestionService = {
    preview(buffer: Buffer){
        let rows: Record<string, string>[];
        try{
            rows = parse(buffer, { columns: true, skip_empty_lines: true, bom: true, trim: true, to: 6 }); 
        } catch {
            throw new AppError(422, "INVALID_CSV", "File could not be parsed as CSV");
        }
        if(rows.length === 0) throw new AppError(422, "EMPTY_CSV", "CSV has no data rows");
        return { headers: Object.keys(rows[0]!), sampleRows: rows.slice(0, 5) };
    },
};

