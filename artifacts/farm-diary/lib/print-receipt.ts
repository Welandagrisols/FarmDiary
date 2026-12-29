import { Platform } from "react-native";
import * as Print from "expo-print";
import { buildSaleReceiptHtml, buildSaleReceiptText } from "@/lib/sale-receipt";
import type { SaleRecord } from "@/lib/sales-storage";

const isSunmi = () => Platform.OS === "android"
  && /sunmi/i.test(String((Platform.constants as { Manufacturer?: string }).Manufacturer));

/** Sunmi devices print on the built-in printer; other phones open the print window. */
export async function printSaleReceipt(sale: SaleRecord, farmName: string): Promise<void> {
  if (isSunmi()) {
    const printer = require("@mitsuharu/react-native-sunmi-printer-library");
    await printer.prepare();
    await printer.printText(buildSaleReceiptText(sale, farmName));
    await printer.lineWrap(4);
    return;
  }
  await Print.printAsync({ html: buildSaleReceiptHtml(sale, farmName) });
}
