import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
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

interface PasteImportDialogProps {
  trigger: React.ReactNode;
  selectedObraId?: string;
  selectedObraNome?: string;
}

const normalizeText = (text: string | undefined) => {
  if (!text) return "";
  return text.toString().trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") || "";
};

const PasteImportDialog = ({ trigger, selectedObraId, selectedObraNome }: PasteImportDialogProps) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [csvContent, setCsvContent] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [importResult, setImportResult] = useState<{ successCount: number, errorCount: number, totalCount: number } | null>(null);
  const [open, setOpen] = useState(false);

  const handleImport = async () => {
    if (!csvContent.trim() || !user) {
      showError("Cole o conteúdo e verifique sua conexão.");
      return;
    }

    if (!selectedObraId) {
      showError("Selecione uma obra antes de importar.");
      return;
    }

    setIsLoading(true);
    setImportResult(null);

    // Detectar delimitador
    let delimiter = ",";
    if (csvContent.includes('\t')) delimiter = '\t';
    else if (csvContent.includes(';')) delimiter = ';';
    
    Papa.parse(csvContent, {
      delimiter: delimiter,
      header: false,
      skipEmptyLines: 'greedy',
      complete: async (results) => {
        const rows = results.data as string[][];
        if (rows.length === 0) {
          showError("Nenhum dado encontrado.");
          setIsLoading(false);
          return;
        }

        let headerRowIndex = -1;
        let colMap = { date: -1, desc: -1, amount: -1 };
        
        // 1. Tentar identificar o cabeçalho explicitamente
        for (let i = 0; i < Math.min(rows.length, 3); i++) {
          const row = rows[i].map(normalizeText);
          const dateIdx = row.findIndex(c => c.includes('data'));
          const descIdx = row.findIndex(c => c.includes('descricao') || c.includes('historico') || c.includes('detalhe'));
          const amountIdx = row.findIndex(c => c.includes('valor') || c.includes('pagamento') || c.includes('saida'));

          if (dateIdx !== -1 && (descIdx !== -1 || amountIdx !== -1)) {
            headerRowIndex = i;
            colMap = { date: dateIdx, desc: descIdx, amount: amountIdx };
            break;
          }
        }

        // 2. Se não achou cabeçalho, tenta adivinhar pelo conteúdo da primeira linha
        if (headerRowIndex === -1) {
          console.log("[PasteImport] Cabeçalho não encontrado. Tentando detecção automática...");
          const firstRow = rows[0];
          
          firstRow.forEach((cell, idx) => {
            const val = cell?.toString().trim() || "";
            // Detecta Data (ex: 16/01/2026)
            if (colMap.date === -1 && /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(val)) {
              colMap.date = idx;
            } 
            // Detecta Valor (ex: R$ 6.000,00 ou 1.250,00)
            else if (colMap.amount === -1 && (val.includes('R$') || /^-?[\d.,]+$/.test(val.replace(/[^\d.,-]/g, '')))) {
              if (val.length > 0 && !/^\d{1,2}[./-]\d{1,2}/.test(val)) { // Evita confundir data com valor
                colMap.amount = idx;
              }
            }
          });

          // A coluna que sobrar (ou a do meio) costuma ser a descrição
          colMap.desc = firstRow.findIndex((_, idx) => idx !== colMap.date && idx !== colMap.amount);
          
          if (colMap.date !== -1) {
            headerRowIndex = -1; // Começa da linha 0
          }
        }

        if (colMap.date === -1 || (colMap.amount === -1 && colMap.desc === -1)) {
          showError("Não foi possível identificar as colunas. Verifique se copiou a Data e o Valor.");
          setIsLoading(false);
          return;
        }

        const rawEntries: RawCostEntry[] = [];
        const startIdx = headerRowIndex + 1;
        
        for (let i = startIdx; i < rows.length; i++) {
          const row = rows[i];
          if (row[colMap.date]) {
            rawEntries.push({
              Data: row[colMap.date],
              Descricao: row[colMap.desc] || 'Lançamento importado',
              Valor: row[colMap.amount] || "0",
            });
          }
        }

        try {
          const result = await importFinancialEntries(rawEntries, user.id, selectedObraId);
          setImportResult({ 
            successCount: result.successCount, 
            errorCount: result.errorCount, 
            totalCount: rawEntries.length 
          });
          
          if (result.successCount > 0) {
            showSuccess(`${result.successCount} lançamentos importados!`);
            queryClient.invalidateQueries({ queryKey: ['financialEntries'] });
            queryClient.invalidateQueries({ queryKey: ['dashboardData'] });
          } else {
            showError("Nenhum registro novo inserido. Verifique os dados.");
          }
        } catch (error) {
          showError(`Erro: ${error instanceof Error ? error.message : "Falha na gravação"}`);
        } finally {
          setIsLoading(false);
        }
      },
      error: (error) => {
        showError("Erro ao processar texto colado.");
        setIsLoading(false);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Importar para: {selectedObraNome || "Selecione uma Obra"}</DialogTitle>
          <DialogDescription>
            Copie os dados do seu Excel e cole abaixo. O sistema identificará automaticamente a Data, Descrição e Valor.
          </DialogDescription>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="csv-paste">Cole os dados aqui:</Label>
            <Textarea 
              id="csv-paste"
              rows={10}
              placeholder="Exemplo:&#10;16/01/2026	Mão de Obra	R$ 6.000,00&#10;16/01/2026	Argamassa	R$ 76,42"
              value={csvContent}
              onChange={(e) => {
                setCsvContent(e.target.value);
                setImportResult(null);
              }}
              disabled={isLoading}
              className="font-mono text-xs"
            />
          </div>

          {importResult && (
            <Alert className={importResult.successCount > 0 ? "border-green-500" : "border-destructive"}>
              <AlertTitle className="flex items-center text-sm font-bold">
                {importResult.successCount > 0 ? <CheckCircle className="h-4 w-4 mr-2 text-green-500" /> : <AlertTriangle className="h-4 w-4 mr-2 text-destructive" />}
                Resultado da Importação
              </AlertTitle>
              <AlertDescription className="text-xs">
                Total de linhas: {importResult.totalCount} | Sucesso: {importResult.successCount} | Falhas: {importResult.errorCount}
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={isLoading}>Fechar</Button>
          <Button onClick={handleImport} disabled={isLoading || !csvContent.trim()}>
            {isLoading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Processando...
              </>
            ) : (
              <>
                <Clipboard className="mr-2 h-4 w-4" />
                Processar e Salvar
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PasteImportDialog;