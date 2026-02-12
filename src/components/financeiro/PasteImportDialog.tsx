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

    // Detectar delimitador (Tab é comum ao copiar do Excel)
    let delimiter = csvContent.includes('\t') ? '\t' : (csvContent.includes(';') ? ';' : ',');
    
    Papa.parse(csvContent, {
      delimiter: delimiter,
      header: false,
      skipEmptyLines: 'greedy',
      complete: async (results) => {
        try {
          const rows = results.data as string[][];
          if (rows.length === 0) throw new Error("Conteúdo colado está vazio.");

          console.log("[PasteImport] Linhas detectadas:", rows.length);

          let colMap = { date: -1, desc: -1, amount: -1 };
          
          // Tenta identificar as colunas analisando a primeira linha com dados
          const firstValidRow = rows[0];
          
          firstValidRow.forEach((cell, idx) => {
            const val = cell?.toString().trim() || "";
            const normVal = normalizeText(val);

            // Identifica DATA
            if (colMap.date === -1 && (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(val) || normVal === 'data')) {
              colMap.date = idx;
            } 
            // Identifica VALOR / PAGAMENTOS
            else if (colMap.amount === -1 && (
              normVal.includes('pagamento') || 
              normVal.includes('valor') || 
              normVal.includes('saida') ||
              val.includes('R$') || 
              (/^-?[\d.,]+$/.test(val.replace(/[^\d.,-]/g, '')) && val.length > 0)
            )) {
              // Garantir que não estamos pegando a data como valor
              if (!/^\d{1,2}[./-]\d{1,2}/.test(val)) {
                colMap.amount = idx;
              }
            }
          });

          // A coluna que sobrou entre as 4 primeiras que não é data nem valor vira descrição
          colMap.desc = firstValidRow.findIndex((_, idx) => idx !== colMap.date && idx !== colMap.amount && idx < 5);
          
          console.log("[PasteImport] Mapeamento de colunas:", colMap);

          if (colMap.date === -1 || colMap.amount === -1) {
             throw new Error("Não conseguimos identificar as colunas de Data e Pagamento automaticamente.");
          }

          // Filtra as linhas, pulando cabeçalhos se existirem
          const rawEntries: RawCostEntry[] = rows
            .filter(row => {
               const cellDate = row[colMap.date]?.toString().trim();
               return cellDate && /^\d{1,2}[./-]\d{1,2}/.test(cellDate); // Só processa se a coluna de data parecer uma data
            })
            .map(row => ({
              Data: row[colMap.date],
              Descricao: row[colMap.desc] || 'Importado via Ctrl+V',
              Valor: row[colMap.amount] || "0",
            }));

          if (rawEntries.length === 0) throw new Error("Nenhum lançamento válido encontrado nas linhas coladas.");

          const result = await importFinancialEntries(rawEntries, user.id, selectedObraId);
          setImportResult({ successCount: result.successCount, errorCount: result.errorCount, totalCount: rawEntries.length });
          
          if (result.successCount > 0) {
            showSuccess(`${result.successCount} lançamentos importados com sucesso!`);
            queryClient.invalidateQueries({ queryKey: ['financialEntries'] });
            queryClient.invalidateQueries({ queryKey: ['dashboardData'] });
          } else {
            showError("Os dados foram lidos, mas nenhum novo lançamento foi gravado.");
          }
        } catch (error) {
          console.error("[PasteImport] Erro:", error);
          showError(error instanceof Error ? error.message : "Erro desconhecido na importação.");
        } finally {
          setIsLoading(false);
        }
      },
      error: (error) => {
        showError("Erro técnico ao processar o texto.");
        setIsLoading(false);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Importar para: {selectedObraNome || "Obra não selecionada"}</DialogTitle>
          <DialogDescription>
            Cole os dados do Excel abaixo (incluindo ou não o cabeçalho).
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
              <AlertTitle className="flex items-center text-sm font-bold">
                {importResult.successCount > 0 ? <CheckCircle className="h-4 w-4 mr-2 text-green-500" /> : <AlertTriangle className="h-4 w-4 mr-2 text-destructive" />}
                Resultado: {importResult.successCount} sucessos / {importResult.errorCount} falhas.
              </AlertTitle>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={isLoading}>Fechar</Button>
          <Button onClick={handleImport} disabled={isLoading || !csvContent.trim()}>
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Clipboard className="mr-2 h-4 w-4" />}
            {isLoading ? "Importando..." : "Importar Agora"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PasteImportDialog;