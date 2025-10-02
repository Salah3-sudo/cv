import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../supabaseClient';
import MortaliteModal from '../components/MortaliteModal';
import DataTable from 'react-data-table-component';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';

const cardStyles = {
  cardContainer: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px', marginBottom: '30px' },
  card: { background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', borderLeft: '5px solid', transition: 'transform 0.2s' },
  cardHover: { transform: 'translateY(-3px)' },
  cardTitle: { fontSize: '18px', fontWeight: '600', color: '#4a5568', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' },
  cardValue: { fontSize: '32px', fontWeight: '700', color: '#2d3748' },
  cardEffectifBorder: { borderLeftColor: '#4299e1' },
  cardMortsBorder: { borderLeftColor: '#e53e3e' },
  cardTotalBorder: { borderLeftColor: '#38a169' },
  cardSmallText: { fontSize: '14px', color: '#718096', marginTop: '5px' }
};

export default function MortaliteList() {
  const ADMIN_IDS = new Set(['3a675ddb-db2e-4d50-a2d6-6e3f35905e96']);

  function formatSupabaseError(error) {
    if (!error) return 'Une erreur est survenue.';
    const code = (error.code || '').toUpperCase();
    const msg = error.message || '';
    if (code === '42501' || /permission denied|not allowed by RLS/i.test(msg)) return 'Action réservée aux administrateurs.';
    if (code === '23505' || /duplicate key|unique constraint/i.test(msg)) return 'Cet enregistrement existe déjà.';
    if (code === '23503' || /foreign key/i.test(msg)) return 'Impossible à cause d'une contrainte de liaison.';
    if (/network|fetch failed|timeout/i.test(msg)) return 'Problème réseau. Réessayez.';
    return msg || 'Une erreur est survenue.';
  }

  const [authUser, setAuthUser] = useState(null);
  const isAdmin = !!authUser && ADMIN_IDS.has(authUser.id);

  const [mortalites, setMortalites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingMortalite, setEditingMortalite] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  const statsParBande = useMemo(() => {
    const stats = {};
    let totalMortsGlobal = 0;
    let totalEffectifActuelGlobal = 0;

    mortalites.forEach(m => {
      const bandeId = m.bande?.id;
      const bandeNumero = m.bande?.numero;
      const effectifActuel = m.bande?.effectif;
      const nomFerme = m.bande?.ferme?.nom || 'Ferme Inconnue';
      const nombreMorts = m.nombre_morts;

      if (bandeId && bandeNumero) {
        if (!stats[bandeId]) {
          stats[bandeId] = {
            id: bandeId,
            numero: bandeNumero,
            ferme: nomFerme,
            effectifActuel: effectifActuel || 0,
            totalMorts: 0,
          };
        }
        stats[bandeId].totalMorts += nombreMorts;
      }
    });

    const statsArray = Object.values(stats).map(s => {
      const effectifInitial = s.effectifActuel + s.totalMorts;
      const perte = effectifInitial > 0 ? (s.totalMorts / effectifInitial) * 100 : 0;

      totalEffectifActuelGlobal += s.effectifActuel;
      totalMortsGlobal += s.totalMorts;

      return { ...s, effectifInitial, perte };
    }).sort((a, b) => a.numero - b.numero);

    const totalEffectifInitialGlobal = totalEffectifActuelGlobal + totalMortsGlobal;
    const perteTotaleGlobale = totalEffectifInitialGlobal > 0 ? (totalMortsGlobal / totalEffectifInitialGlobal) * 100 : 0;

    if (statsArray.length > 0) {
      statsArray.unshift({
        id: 'TOTAL',
        numero: 'Total Général',
        ferme: 'Toutes les bandes',
        effectifActuel: totalEffectifActuelGlobal,
        totalMorts: totalMortsGlobal,
        perte: perteTotaleGlobale,
        effectifInitial: totalEffectifInitialGlobal
      });
    }

    return statsArray;
  }, [mortalites]);

  const fetchMortalites = async () => {
    try {
      const { data, error } = await supabase
        .from('mortalite')
        .select(`
          *, 
          bande:bande_id (
            id,
            numero,
            effectif,
            ferme:ferme_id(nom)
          )
        `)
        .order('date_mort', { ascending: false })
        .order('date_creation', { ascending: false });
      if (error) throw error;
      setMortalites(data || []);
    } catch (error) {
      console.error('Erreur lors du chargement des mortalités:', error);
      alert(formatSupabaseError(error));
    } finally {
      setLoading(false);
    }
  };

  const deleteMortalite = async (id) => {
    if (!isAdmin) {
      alert('Action réservée aux administrateurs.');
      return;
    }
    if (!confirm('Êtes-vous sûr de vouloir supprimer cet enregistrement de mortalité ? L\'effectif de la bande sera mis à jour par le serveur.')) return;
    try {
      const { error } = await supabase.from('mortalite').delete().eq('id', id);
      if (error) throw error;
      setMortalites(mortalites.filter(m => m.id !== id));
      alert('Enregistrement supprimé avec succès.');
    } catch (error) {
      console.error('Erreur lors de la suppression:', error);
      alert(formatSupabaseError(error));
    }
  };

  const openModal = (mortalite = null) => {
    if (mortalite && !isAdmin) {
      alert('Action réservée aux administrateurs.');
      return;
    }
    const mortaliteForEdit = mortalite ? { ...mortalite, bande_id: mortalite.bande?.id || '' } : null;
    setEditingMortalite(mortaliteForEdit);
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingMortalite(null);
  };

  const handleSave = () => {
    closeModal();
    fetchMortalites();
  };

  const formatDate = (dateString) => {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const filteredMortalites = mortalites.filter(m =>
    m.nombre_morts.toString().includes(searchTerm) ||
    (m.cause && m.cause.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (m.bande && m.bande.numero.toString().includes(searchTerm)) ||
    (m.bande && m.bande.ferme?.nom && m.bande.ferme.nom.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => setAuthUser(user || null));
    fetchMortalites();
  }, []);

  const columns = [
    {
      name: "Bande #",
      selector: row => row.bande?.numero,
      sortable: true,
      cell: row => (
        <span title={`Ferme: ${row.bande?.ferme?.nom || 'Inconnue'}`}>
          {row.bande?.numero} ({row.bande?.ferme?.nom || 'Inconnue'})
        </span>
      ),
      width: '180px'
    },
    { name: "Date", selector: row => row.date_mort, format: row => formatDate(row.date_mort), sortable: true, width: '120px' },
    {
      name: "Nombre de morts",
      selector: row => row.nombre_morts,
      sortable: true,
      cell: row => <span style={{ fontWeight: 'bold', color: '#e53e3e' }}>{row.nombre_morts} 💀</span>,
      width: '150px'
    },
    { name: "Cause", selector: row => row.cause || '-', sortable: true },
    { name: "Remarques", selector: row => row.remarques || '-', sortable: false, wrap: true },
    {
      name: "Actions",
      cell: row => (
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={() => openModal(row)}
            style={{ padding: '6px 10px', backgroundColor: '#3182ce', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px' }}
            disabled={!isAdmin}
            title={!isAdmin ? 'Action réservée aux administrateurs' : 'Modifier'}
          >
            ✏️
          </button>
          <button
            onClick={() => deleteMortalite(row.id)}
            style={{ padding: '6px 10px', backgroundColor: '#e53e3e', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px' }}
            disabled={!isAdmin}
            title={!isAdmin ? 'Action réservée aux administrateurs' : 'Supprimer'}
          >
            🗑️
          </button>
        </div>
      ),
      ignoreRowClick: true,
      allowOverflow: true,
      button: true,
      width: '120px'
    }
  ];

  const exportStatsParBandePDF = () => {
    const doc = new jsPDF('p', 'mm', 'a4');
    
    // En-tête amélioré
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text("📊 RAPPORT DE MORTALITÉ PAR BANDE", 14, 15);
    
    doc.setFontSize(11);
    doc.setFont(undefined, 'normal');
    doc.text(`Généré le : ${formatDate(new Date().toISOString())}`, 14, 22);
    doc.text(`Nombre total de bandes : ${statsParBande.filter(s => s.id !== 'TOTAL').length}`, 14, 28);

    const totalStats = statsParBande.find(s => s.id === 'TOTAL');

    // Statistiques globales en haut
    if (totalStats) {
      doc.setFontSize(14);
      doc.setFont(undefined, 'bold');
      doc.text("🌍 RÉSUMÉ GLOBAL", 14, 38);
      
      const globalStatsData = [
        ["📈 Effectif Initial Total", totalStats.effectifInitial.toLocaleString('fr-FR')],
        ["📊 Effectif Actuel Total", totalStats.effectifActuel.toLocaleString('fr-FR')],
        ["💀 Total Général des Morts", totalStats.totalMorts.toLocaleString('fr-FR')],
        ["📉 Taux de Perte Global", `${totalStats.perte.toFixed(2)}%`]
      ];

      autoTable(doc, {
        startY: 42,
        head: [['Statistique Globale', 'Valeur']],
        body: globalStatsData,
        styles: { 
          fontSize: 11, 
          cellPadding: 4,
          halign: 'left'
        },
        headStyles: { 
          fillColor: [34, 139, 34], 
          textColor: 255, 
          fontStyle: 'bold',
          fontSize: 12
        },
        columnStyles: { 
          0: { cellWidth: 80, fontStyle: 'bold' },
          1: { cellWidth: 60, fontStyle: 'bold', halign: 'right', fillColor: [240, 248, 255] }
        },
        theme: 'grid'
      });
    }

    // Tableau détaillé de toutes les bandes
    const startYForBands = totalStats ? doc.lastAutoTable.finalY + 15 : 45;
    
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text("📋 DÉTAIL PAR BANDE", 14, startYForBands - 5);

    const tableData = statsParBande
      .filter(s => s.id !== 'TOTAL')
      .sort((a, b) => a.numero - b.numero) // Tri par numéro de bande
      .map((s, index) => ([
        s.numero.toString(),
        s.ferme.length > 20 ? s.ferme.substring(0, 17) + '...' : s.ferme,
        s.effectifInitial.toLocaleString('fr-FR'),
        s.effectifActuel.toLocaleString('fr-FR'),
        s.totalMorts.toLocaleString('fr-FR'),
        `${s.perte.toFixed(1)}%`
      ]));

    autoTable(doc, {
      startY: startYForBands,
      head: [['Bande #', 'Ferme', 'Effectif Initial', 'Effectif Actuel', 'Total Morts', 'Taux Perte (%)']],
      body: tableData,
      styles: { 
        fontSize: 10, 
        cellPadding: 3,
        lineColor: [200, 200, 200],
        lineWidth: 0.1
      },
      headStyles: { 
        fillColor: [220, 20, 60], 
        textColor: 255, 
        fontStyle: 'bold',
        fontSize: 11
      },
      columnStyles: { 
        0: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 45, halign: 'left' },
        2: { cellWidth: 25, halign: 'right' },
        3: { cellWidth: 25, halign: 'right' },
        4: { cellWidth: 25, halign: 'right', fontStyle: 'bold', textColor: [220, 20, 60] },
        5: { cellWidth: 25, halign: 'right', fontStyle: 'bold' }
      },
      alternateRowStyles: { fillColor: [248, 248, 248] },
      theme: 'striped',
      margin: { left: 14, right: 14 }
    });

    // Pied de page avec informations supplémentaires
    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(9);
    doc.setFont(undefined, 'italic');
    doc.text("💡 Ce rapport inclut toutes les bandes avec au moins un enregistrement de mortalité.", 14, finalY);
    doc.text("📞 Pour plus d'informations, contactez l'administrateur du système.", 14, finalY + 5);

    doc.save("rapport_mortalite_complet.pdf");
  };

  const exportPDF = () => {
    const doc = new jsPDF('p', 'mm', 'a4');
    
    // En-tête amélioré
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text("💀 LISTE DÉTAILLÉE DES MORTALITÉS", 14, 15);
    
    doc.setFontSize(11);
    doc.setFont(undefined, 'normal');
    doc.text(`Généré le : ${formatDate(new Date().toISOString())}`, 14, 22);
    doc.text(`Nombre d'enregistrements : ${filteredMortalites.length}`, 14, 28);

    // Statistiques rapides
    const totalMortsListe = filteredMortalites.reduce((sum, m) => sum + m.nombre_morts, 0);
    doc.text(`Total des morts dans cette liste : ${totalMortsListe.toLocaleString('fr-FR')}`, 14, 34);

    autoTable(doc, {
      head: [["Bande # (Ferme)", "Date", "Nb Morts", "Cause", "Remarques"]],
      body: filteredMortalites.map(m => [
        `${m.bande?.numero} (${m.bande?.ferme?.nom || 'Inconnue'})`,
        formatDate(m.date_mort),
        m.nombre_morts.toLocaleString('fr-FR'),
        (m.cause || "-").length > 25 ? (m.cause || "-").substring(0, 22) + "..." : (m.cause || "-"),
        (m.remarques || "-").length > 30 ? (m.remarques || "-").substring(0, 27) + "..." : (m.remarques || "-")
      ]),
      startY: 40,
      styles: { 
        fontSize: 9, 
        cellPadding: 3,
        lineColor: [200, 200, 200],
        lineWidth: 0.1
      },
      headStyles: { 
        fillColor: [220, 20, 60], 
        textColor: 255, 
        fontStyle: 'bold',
        fontSize: 10
      },
      columnStyles: {
        0: { cellWidth: 45, halign: 'left' },
        1: { cellWidth: 25, halign: 'center' },
        2: { cellWidth: 20, halign: 'right', fontStyle: 'bold', textColor: [220, 20, 60] },
        3: { cellWidth: 40, halign: 'left' },
        4: { cellWidth: 50, halign: 'left' }
      },
      alternateRowStyles: { fillColor: [248, 248, 248] },
      theme: 'striped',
      margin: { left: 14, right: 14 }
    });

    // Pied de page
    const finalY = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(9);
    doc.setFont(undefined, 'italic');
    doc.text("📋 Liste complète des enregistrements de mortalité par ordre chronologique décroissant.", 14, finalY);

    doc.save("liste_mortalites_detaillee.pdf");
  };

  const exportStatsParBandeExcel = () => {
    const totalStats = statsParBande.find(s => s.id === 'TOTAL');
    const excelData = statsParBande
      .filter(s => s.id !== 'TOTAL')
      .sort((a, b) => b.numero - a.numero)
      .map(s => ({
        'Bande #': s.numero,
        Ferme: s.ferme,
        'Effectif Initial': s.effectifInitial,
        'Effectif Actuel': s.effectifActuel,
        'Total Morts': s.totalMorts,
        'Taux de Perte (%)': parseFloat(s.perte.toFixed(2))
      }));

    if (totalStats) {
      excelData.push({
        'Bande #': 'TOTAL GÉNÉRAL',
        Ferme: 'Toutes les bandes',
        'Effectif Initial': totalStats.effectifInitial,
        'Effectif Actuel': totalStats.effectifActuel,
        'Total Morts': totalStats.totalMorts,
        'Taux de Perte (%)': parseFloat(totalStats.perte.toFixed(2))
      });
    }

    const ws = XLSX.utils.json_to_sheet(excelData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Stats_Mortalite_Bande");
    const excelBuffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    saveAs(new Blob([excelBuffer], { type: "application/octet-stream" }), "statistiques_mortalite_par_bande.xlsx");
  };

  const exportExcel = () => {
    const excelData = filteredMortalites.map(m => ({
      "Bande #": m.bande?.numero,
      Ferme: m.bande?.ferme?.nom || "Non renseignée",
      "Date de la mort": formatDate(m.date_mort),
      "Nombre de morts": m.nombre_morts,
      Cause: m.cause || "-",
      Remarques: m.remarques || "-",
      Création: new Date(m.date_creation).toLocaleDateString(),
    }));
    const ws = XLSX.utils.json_to_sheet(excelData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Mortalites");
    const excelBuffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    saveAs(new Blob([excelBuffer], { type: "application/octet-stream" }), "mortalites_brutes.xlsx");
  };

  const styles = {
    container: { minHeight: '100vh', backgroundColor: '#f8fafc', padding: '20px' },
    header: { background: 'linear-gradient(135deg,rgb(255, 255, 255) 30%, #1e293b 100%)', borderRadius: '12px', padding: '30px', marginBottom: '30px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' },
    title: { fontSize: '32px', fontWeight: '700', marginBottom: '10px', margin: 0 },
    subtitle: { fontSize: '16px', margin: 0, opacity: 0.9 },
    controls: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '15px' },
    searchBox: { padding: '12px 16px', border: '2px solid #e2e8f0', borderRadius: '8px', fontSize: '16px', minWidth: '300px', outline: 'none' },
    addButton: { background: 'linear-gradient(135deg,#e53e3e 0%,#a00000 100%)', color: 'white', border: 'none', padding: '12px 24px', borderRadius: '8px', fontSize: '16px', fontWeight: '600', cursor: 'pointer', transition: 'transform 0.2s' },
    loading: { textAlign: 'center', padding: '50px', fontSize: '18px', color: '#718096' },
    emptyState: { textAlign: 'center', padding: '50px', color: '#718096' },
    emptyIcon: { fontSize: '64px', marginBottom: '20px' },
    tableContainer: { background: "white", padding: "20px", borderRadius: "12px", boxShadow: "0 4px 6px rgba(0,0,0,0.05)", border: '1px solid #e2e8f0' },
    tableTitle: { marginBottom: "20px", fontSize: '24px', fontWeight: '600', color: '#2d3748', margin: '0 0 20px 0' },
    exportButtons: { marginTop: "15px", display: "flex", gap: "10px", flexWrap: 'wrap' },
    exportButton: { padding: "10px 16px", color: "white", border: "none", borderRadius: "8px", cursor: 'pointer', fontSize: '14px', fontWeight: '500', transition: 'transform 0.2s' },
    pdfListButton: { backgroundColor: "#dc2626" },
    excelListButton: { backgroundColor: "#059669" },
    statsPdfButton: { backgroundColor: "#f59e0b" },
    statsExcelButton: { backgroundColor: "#10b981" }
  };

  if (loading) {
    return (
      <div style={styles.container}>
        <div style={styles.loading}>
          <div style={{ fontSize: '48px', marginBottom: '20px' }}>💀</div>
          Chargement des mortalités...
        </div>
      </div>
    );
  }

  const CardStat = ({ title, value, effectifActuel, effectifInitial, borderStyle, icon, description }) => {
    const [isHovered, setIsHovered] = useState(false);
    const perte = effectifInitial > 0 ? ((value / effectifInitial) * 100).toFixed(2) : 0;

    return (
      <div
        style={{ ...cardStyles.card, ...borderStyle, ...(isHovered ? cardStyles.cardHover : {}) }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        title={description}
      >
        <div style={cardStyles.cardTitle}>{icon} {title}</div>
        <div style={cardStyles.cardValue}>{value.toLocaleString('fr-FR')}</div>
        {effectifActuel !== undefined && (
          <div style={cardStyles.cardSmallText}>
            Initial : <strong>{effectifInitial.toLocaleString('fr-FR')}</strong>
            {' '}| Actuel : <strong>{effectifActuel.toLocaleString('fr-FR')}</strong>
            {effectifInitial > 0 && value > 0 && <> | Perte: <strong>{perte}%</strong></>}
          </div>
        )}
      </div>
    );
  };

  const totalStats = statsParBande.find(s => s.id === 'TOTAL');

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <h1 style={styles.title}>💀 Gestion des Mortalités</h1>
        <p style={styles.subtitle}>Enregistrez les pertes d'animaux pour mettre à jour automatiquement l'effectif des bandes.</p>
      </div>

      <h2 style={{ fontSize: '24px', fontWeight: '600', color: '#2d3748', marginBottom: '15px' }}>Statistiques Récapitulatives</h2>
      <div style={cardStyles.cardContainer}>
        {totalStats && (
          <CardStat
            title="Total Général des Morts"
            value={totalStats.totalMorts}
            effectifActuel={totalStats.effectifActuel}
            effectifInitial={totalStats.effectifInitial}
            borderStyle={cardStyles.cardTotalBorder}
            icon="🌍"
            description="Nombre total de pertes sur toutes les bandes et l'effectif total actuel de ces bandes."
          />
        )}
        {statsParBande
          .filter(s => s.id !== 'TOTAL')
          .sort((a, b) => b.totalMorts - a.totalMorts)
          .map(bande => (
            <CardStat
              key={bande.id}
              title={`Bande #${bande.numero} - ${bande.ferme}`}
              value={bande.totalMorts}
              effectifActuel={bande.effectifActuel}
              effectifInitial={bande.effectifInitial}
              borderStyle={bande.totalMorts > 0 ? cardStyles.cardMortsBorder : cardStyles.cardEffectifBorder}
              icon={bande.totalMorts > 0 ? "🔥" : "👍"}
              description={`Total des morts pour la Bande ${bande.numero} (${bande.ferme})`}
            />
          ))}
      </div>

      {statsParBande.length > 1 && (
        <>
          <h3 style={{ fontSize: '18px', fontWeight: '500', color: '#4a5568', marginTop: '-10px', marginBottom: '10px' }}>Exporter les Statistiques par Bande :</h3>
          <div style={{ ...styles.exportButtons, marginTop: '0px', marginBottom: '30px', justifyContent: 'flex-start' }}>
            <button
              onClick={exportStatsParBandePDF}
              style={{ ...styles.exportButton, ...styles.statsPdfButton }}
              onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
              onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
            >
              📊 Stats PDF (Totaux)
            </button>
            <button
              onClick={exportStatsParBandeExcel}
              style={{ ...styles.exportButton, ...styles.statsExcelButton }}
              onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
              onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
            >
              📈 Stats Excel (Totaux)
            </button>
          </div>
        </>
      )}

      <div style={styles.controls}>
        <input
          type="text"
          placeholder="🔍 Rechercher par bande, cause, ferme..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          style={styles.searchBox}
          onFocus={(e) => e.currentTarget.style.borderColor = '#667eea'}
          onBlur={(e) => e.currentTarget.style.borderColor = '#e2e8f0'}
        />
        <button
          onClick={() => openModal()}
          style={styles.addButton}
          onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
          onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
        >
          ➕ Enregistrer une Mortalité
        </button>
      </div>

      {filteredMortalites.length === 0 ? (
        <div style={styles.emptyState}>
          <div style={styles.emptyIcon}>⚰️</div>
          <h3>Aucun enregistrement de mortalité trouvé</h3>
          <p>{searchTerm ? 'Aucun enregistrement ne correspond à votre recherche' : 'Commencez par enregistrer votre première mortalité.'}</p>
        </div>
      ) : (
        <div style={styles.tableContainer}>
          <h2 style={styles.tableTitle}>📊 Tableau des Mortalités ({filteredMortalites.length} enregistrements)</h2>
          <DataTable
            columns={columns}
            data={filteredMortalites}
            pagination
            highlightOnHover
            striped
            responsive
          />
          <div style={styles.exportButtons}>
            <button
              onClick={exportPDF}
              style={{ ...styles.exportButton, ...styles.pdfListButton }}
              onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
              onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
            >
              📄 Export Liste PDF
            </button>
            <button
              onClick={exportExcel}
              style={{ ...styles.exportButton, ...styles.excelListButton }}
              onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
              onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
            >
              📊 Export Liste Excel
            </button>
          </div>
        </div>
      )}

      {showModal && (
        <MortaliteModal
          mortalite={editingMortalite}
          onSave={handleSave}
          onClose={closeModal}
        />
      )}
    </div>
  );
}