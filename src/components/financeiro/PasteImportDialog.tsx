import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Loader2, AlertTriangle, CheckCircle, Clipboard } from "lucide-react";
import { useState } from "react";
import Papa from 'papaparse';
import { useAuth } from "@/integrations/supabase/auth-provider";
import { importFinancialEntries, RawCostEntry } from "@/utils/importer";
import { showError, showSuccess } from "@/utils/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useQueryClient } from "@tanstack/react-query";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

const normalizeText = (text: string | undefined) => {
  if (!text) return "";
  return text.toString().trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") || "";
};

const PasteImportDialog = ({ trigger, selectedObraId, selectedObraNome }: { trigger: React.ReactNode, selectedObraId?: string, selectedObraNome?: string }) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [csvContent, setCsvContent] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [importResult, setImportResult] = useState<{ successCount: number, errorCount: number, totalCount: number } | null>(null);
  const [open, setOpen] = useState(false);

  const handleImport = async () => {
    if (!csvContent.trim() || !user || !selectedObraId) {
      showError("Verifique se a obra está selecionada e os dados foram colados.");
      return;
    }

    setIsLoading(true);
    setImportResult(null);

    let delimiter = csvContent.includes('\t') ? '\t' : (csvContent.includes(';') ? ';' : ',');
    
    Papa.parse(csvContent, {
      delimiter: delimiter,
      header: false,
      skipEmptyLines: 'greedy',
      complete: async (results) => {
        try {
          const rows = results.data as string[][];
          if (rows.length === 0) throw new Error("Conteúdo colado está vazio.");

          // Mapeamento de colunas
          let colMap = { date: -1, desc: -1, amount: -1 };
          
          // Analisamos as primeiras linhas para identificar o padrão
          const sampleRows = rows.slice(0, 3);
          
          sampleRows.forEach((row) => {
            row.forEach((cell, idx) => {
              const val = cell?.toString().trim() || "";
              const normVal = normalizeText(val);

              // 1. Identifica DATA (padrão 00/00/0000 ou palavra 'data')
              if (colMap.date === -1 && (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(val) || normVal === 'data')) {
                colMap.date = idx;
              } 
              // 2. Identifica PAGAMENTOS / VALOR
              else if (colMap.amount === -1 && (
                normVal.includes('pagamento') || normVal.includes('valor') || 
                val.includes('R$') || (/^-?[\d.,]+$/.test(val.replace(/[^\d.,-]/g, '')) && val.length > 0 && !/^\d{1,2}[./-]\d{1,2}/.test(val))
              )) {
                colMap.amount = idx;
              }
            });
          });

          // 3. Identifica DESCRIÇÃO (A primeira coluna que tem texto, não é vazia, e não é data nem valor)
          // Geralmente é a coluna que sobra entre as principais
          for (let i = 0; i < sampleRows[0].length; i++) {
            const val = sampleRows[0][i]?.toString().trim() || "";
            if (i !== colMap.date && i !== colMap.amount && val.length > 1) {
              colMap.desc = i;
              break;
            }
          }

          if (colMap.date === -1 || colMap.amount === -1) {
             throw new Error("Não identificamos Data ou Pagamentos. Verifique o conteúdo colado.");
          }

          const rawEntries: RawCostEntry[] = rows
            .filter(row => {
               const cellDate = row[colMap.date]?.toString().trim();
               return cellDate && /^\d{1,2}[./-]\d{1,2}/.test(cellDate);
            })
            .map(row => ({
              Data: row[colMap.date],
              Descricao: row[colMap.desc]?.trim() || 'Importado',
              Valor: row[colMap.amount] || "0",
            }));

          if (rawEntries.length === 0) throw new Error("Nenhum lançamento válido encontrado.");

          const result = await importFinancialEntries(rawEntries, user.id, selectedObraId);
          setImportResult({ successCount: result.successCount, errorCount: result.errorCount, totalCount: rawEntries.length });
          
          if (result.successCount > 0) {
            showSuccess(`${result.successCount} lançamentos importados!`);
            queryClient.invalidateQueries({ queryKey: ['financialEntries'] });
            queryClient.invalidateQueries({ queryKey: ['dashboardData'] });
          }
        } catch (error) {
          showError(error instanceof Error ? error.message : "Falha na importação.");
        } finally {
          setIsLoading(false);
        }
      },
      error: () => setIsLoading(false)
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Importar para: {selectedObraNome || "Obra não selecionada"}</DialogTitle>
          <DialogDescription>
            Cole os dados do Excel abaixo. O sistema identificará automaticamente as colunas.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <Textarea 
            rows={10}
            placeholder="Cole aqui (Ex: 13/03/2025	Terreno	R$ 285.000,00)"
            value={csvContent}
            onChange={(e) => {
                setCsvContent(e.target.value);
                setImportResult(null);
            }}
            disabled={isLoading}
            className="font-mono text-xs"
          />
          {importResult && (
            <Alert className={importResult.successCount > 0 ? "border-green-500" : "border-destructive"}>
              <AlertTitle className="text-sm font-bold">
                {importResult.successCount > 0 ? "Sucesso!" : "Atenção"}
              </AlertTitle>
              <AlertDescription className="text-xs">
                Processados: {importResult.totalCount} | Sucesso: {importResult.successCount} | Falhas: {importResult.errorCount}
              </AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)}>Fechar</Button>
          <Button onClick={handleImport} disabled={isLoading || !csvContent.trim()}>
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clipboard className="mr-2 h-4 w-4" />}
            Importar Agora
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PasteImportDialog;