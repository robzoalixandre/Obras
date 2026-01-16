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
          if (rows.length === 0) throw new Error("Conteúdo vazio.");

          let colMap = { date: -1, desc: -1, amount: -1 };
          const firstRow = rows[0];
          
          firstRow.forEach((cell, idx) => {
            const val = cell?.toString().trim() || "";
            if (colMap.date === -1 && /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(val)) colMap.date = idx;
            else if (colMap.amount === -1 && (val.includes('R$') || /^-?[\d.,]+$/.test(val.replace(/[^\d.,-]/g, '')))) colMap.amount = idx;
          });

          colMap.desc = firstRow.findIndex((_, idx) => idx !== colMap.date && idx !== colMap.amount);
          
          if (colMap.date === -1) throw new Error("Não identificamos uma coluna de DATA.");

          const rawEntries: RawCostEntry[] = rows.map(row => ({
            Data: row[colMap.date],
            Descricao: row[colMap.desc] || 'Importado',
            Valor: row[colMap.amount] || "0",
          }));

          const result = await importFinancialEntries(rawEntries, user.id, selectedObraId);
          setImportResult({ successCount: result.successCount, errorCount: result.errorCount, totalCount: rawEntries.length });
          
          if (result.successCount > 0) {
            showSuccess(`${result.successCount} lançamentos importados!`);
            queryClient.invalidateQueries({ queryKey: ['financialEntries'] });
            queryClient.invalidateQueries({ queryKey: ['dashboardData'] });
          } else {
            showError("Nenhum dado válido processado.");
          }
        } catch (error) {
          console.error("[PasteImport] Erro fatal:", error);
          showError(`Erro: ${error instanceof Error ? error.message : "Falha na importação"}`);
        } finally {
          setIsLoading(false);
        }
      },
      error: (error) => {
        showError("Erro ao processar texto.");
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
          <DialogDescription>Cole os dados do Excel abaixo. O sistema identificará data e valor.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <Textarea 
            rows={10}
            placeholder="Data	Descrição	Valor..."
            value={csvContent}
            onChange={(e) => setCsvContent(e.target.value)}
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
            {isLoading ? "Processando..." : "Importar Agora"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PasteImportDialog;