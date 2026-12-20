use crate::atomic::write_atomic;
use crate::error::StorageError;
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use tok_core::id::NodeId;
use tok_core::model::{DocumentModel, DocumentRoot, ParagraphNode};
use tok_core::transaction::CompoundTransaction;

/// File-backed crash-resilient workspace for active user sessions.
///
/// Stores snapshots atomically in `doc_root.json` and `paragraphs.json`, and
/// appends transactions to `transactions.jsonl` without requiring an embedded
/// database dependency (`redb` removed).
pub struct DocumentWorkspace {
    dir: PathBuf,
    _temp_guard: Option<tempfile::TempDir>,
}

impl DocumentWorkspace {
    /// Opens or creates an active workspace directory at the given path.
    pub fn open_or_create(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let dir = path.as_ref().to_path_buf();
        fs::create_dir_all(&dir)?;
        Ok(Self {
            dir,
            _temp_guard: None,
        })
    }

    /// Creates a transient workspace in a temporary directory.
    pub fn create_temporary() -> Result<Self, StorageError> {
        let tmp = tempfile::Builder::new()
            .prefix("tok_workspace_")
            .tempdir()?;
        let dir = tmp.path().to_path_buf();
        Ok(Self {
            dir,
            _temp_guard: Some(tmp),
        })
    }

    fn root_path(&self) -> PathBuf {
        self.dir.join("doc_root.json")
    }

    fn paragraphs_path(&self) -> PathBuf {
        self.dir.join("paragraphs.json")
    }

    fn tx_log_path(&self) -> PathBuf {
        self.dir.join("transactions.jsonl")
    }

    /// Saves a complete snapshot of the DocumentModel atomically.
    pub fn save_snapshot(&self, doc: &DocumentModel) -> Result<(), StorageError> {
        let root = doc.root();
        let root_json = serde_json::to_vec(root)?;
        write_atomic(&self.root_path(), |mut f| {
            f.write_all(&root_json)?;
            Ok(f)
        })?;

        let mut paragraphs: BTreeMap<String, &ParagraphNode> = BTreeMap::new();
        for para in root
            .sections
            .iter()
            .flat_map(|s| &s.flows)
            .flat_map(|f| &f.paragraphs)
        {
            paragraphs.insert(para.id.to_string(), para);
        }
        let paras_json = serde_json::to_vec(&paragraphs)?;
        write_atomic(&self.paragraphs_path(), |mut f| {
            f.write_all(&paras_json)?;
            Ok(f)
        })?;
        Ok(())
    }

    /// Loads the latest document snapshot from the workspace.
    pub fn load_document(&self) -> Result<DocumentModel, StorageError> {
        let path = self.root_path();
        if !path.exists() {
            return Err(StorageError::DocumentModel(
                "Document root not found in workspace".into(),
            ));
        }
        let bytes = fs::read(&path)?;
        let root: DocumentRoot = serde_json::from_slice(&bytes)?;
        Ok(DocumentModel::new(root))
    }

    /// Loads a single paragraph of the latest snapshot without parsing the
    /// whole document root.
    pub fn load_paragraph(&self, id: NodeId) -> Result<Option<ParagraphNode>, StorageError> {
        let path = self.paragraphs_path();
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&path)?;
        let mut map: BTreeMap<String, ParagraphNode> = serde_json::from_slice(&bytes)?;
        Ok(map.remove(&id.to_string()))
    }

    /// Appends a transactional edit to the persistent WAL log.
    pub fn record_transaction(
        &self,
        tx: &CompoundTransaction,
        tx_index: u64,
    ) -> Result<(), StorageError> {
        let line = serde_json::to_string(&(tx_index, tx))?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.tx_log_path())?;
        writeln!(file, "{line}")?;
        file.sync_all()?;
        Ok(())
    }

    /// Loads the recorded transaction history from the workspace, in index order.
    pub fn load_transactions(&self) -> Result<Vec<CompoundTransaction>, StorageError> {
        let path = self.tx_log_path();
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = fs::File::open(path)?;
        let reader = BufReader::new(file);
        let mut ordered: BTreeMap<u64, CompoundTransaction> = BTreeMap::new();
        for line in reader.lines() {
            let line = line?;
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let (idx, tx): (u64, CompoundTransaction) = serde_json::from_str(trimmed)?;
            ordered.insert(idx, tx);
        }
        Ok(ordered.into_values().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tok_core::id::FractionalIndex;

    #[test]
    fn snapshot_drops_deleted_paragraphs() {
        let ws = DocumentWorkspace::create_temporary().unwrap();
        let mut root = DocumentRoot::new("t");
        let flow = root.sections[0].main_flow_mut().unwrap();
        let keep = ParagraphNode::new(FractionalIndex::new("a"), "x", "נשאר");
        let gone = ParagraphNode::new(FractionalIndex::new("b"), "x", "נמחק");
        let (keep_id, gone_id) = (keep.id, gone.id);
        flow.add_paragraph(keep);
        flow.add_paragraph(gone);
        ws.save_snapshot(&DocumentModel::new(root.clone())).unwrap();
        assert!(ws.load_paragraph(gone_id).unwrap().is_some());

        root.sections[0].flows[0]
            .paragraphs
            .retain(|p| p.id != gone_id);
        ws.save_snapshot(&DocumentModel::new(root)).unwrap();
        assert!(ws.load_paragraph(gone_id).unwrap().is_none());
        assert_eq!(ws.load_paragraph(keep_id).unwrap().unwrap().text, "נשאר");
    }

    #[test]
    fn load_document_from_empty_workspace_is_an_error() {
        let ws = DocumentWorkspace::create_temporary().unwrap();
        assert!(ws.load_document().is_err());
        assert!(ws.load_transactions().unwrap().is_empty());
    }
}
