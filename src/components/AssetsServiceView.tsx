import React, { useMemo, useState } from 'react';
import { Plus, QrCode, Search, Sparkles, Wrench } from 'lucide-react';
import QRCode from 'qrcode';
import { evaluateAssetLifecycle } from '../engines/pricingAndAssets.ts';
import { auth } from '../lib/firebase.ts';
import {
  makeId,
  saveDocumentWithTimestamps,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type Asset } from '../types/enterprise.ts';

interface Props {
  mode: 'assets' | 'warranty' | 'service';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const AssetsServiceView: React.FC<Props> = ({
  mode,
  data,
  role,
  branchFilter,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [search, setSearch] = useState('');
  const [warrantyTierFilter, setWarrantyTierFilter] = useState<string>('all');
  const [qrAsset, setQrAsset] = useState<{ asset: Asset; dataUrl: string } | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [showRegisterAsset, setShowRegisterAsset] = useState(false);
  const [showLogService, setShowLogService] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [newAsset, setNewAsset] = useState({
    serialNumber: '',
    productId: data.products[0]?.id || '',
    customerId: data.customers[0]?.id || '',
    branchId: branchFilter || data.branches[0]?.id || 'branch_addis_hq',
    installationLocation: '',
    installationDate: new Date().toISOString().slice(0, 10),
    warrantyMonths: 24,
    monthlyPageVolume: 6500,
  });

  const [newService, setNewService] = useState({
    assetId: data.assets[0]?.id || '',
    faultDescription: '',
    diagnosis: '',
    partsReplaced: '',
    laborCost: 85,
    serviceCost: 0,
    warrantyClaimStatus: 'Covered Under Warranty' as const,
    technicianName: 'Abebe Kebede',
    serviceDate: new Date().toISOString().slice(0, 10),
    nextMaintenanceDate: '',
  });

  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

  const evaluatedAssets = useMemo(() => {
    const q = search.toLowerCase();
    return data.assets
      .filter((a) => !branchFilter || a.branchId === branchFilter)
      .map((asset) => ({
        asset,
        eval: evaluateAssetLifecycle(asset, data.serviceRecords),
      }))
      .filter(({ asset, eval: ev }) => {
        const matchQ =
          !q ||
          `${asset.serialNumber} ${asset.assetTag} ${asset.model} ${asset.customerName} ${asset.installationLocation}`
            .toLowerCase()
            .includes(q);
        const matchTier =
          warrantyTierFilter === 'all' ||
          (warrantyTierFilter === 'expiring'
            ? ev.daysUntilExpiry >= 0 && ev.daysUntilExpiry <= 90
            : ev.alertTier === warrantyTierFilter);
        return matchQ && matchTier;
      });
  }, [data.assets, data.serviceRecords, branchFilter, search, warrantyTierFilter]);

  const selectedAsset = data.assets.find((a) => a.id === selectedAssetId) ?? null;
  const selectedAssetServices = useMemo(
    () =>
      selectedAsset
        ? data.serviceRecords.filter(
            (s) => s.assetId === selectedAsset.id || s.serialNumber === selectedAsset.serialNumber,
          )
        : [],
    [selectedAsset, data.serviceRecords],
  );

  async function openQrModal(asset: Asset) {
    const payload = JSON.stringify({
      assetTag: asset.assetTag,
      serialNumber: asset.serialNumber,
      model: asset.model,
      customer: asset.customerName,
    });
    const dataUrl = await QRCode.toDataURL(payload, { width: 220, margin: 2 });
    setQrAsset({ asset, dataUrl });
  }

  async function handleRegisterAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!perms.manageAssetsAndService) {
      setError(`Role ${role} cannot register hardware assets.`);
      return;
    }
    const prod = data.products.find((p) => p.id === newAsset.productId);
    const cust = data.customers.find((c) => c.id === newAsset.customerId);
    if (!prod || !cust) return;

    setError('');
    try {
      const id = makeId('ast');
      const assetTag = `AST-${String(Math.floor(1000 + Math.random() * 8999))}`;
      const start = new Date(newAsset.installationDate);
      const expiry = new Date(start);
      expiry.setMonth(expiry.getMonth() + (Number(newAsset.warrantyMonths) || prod.warrantyMonths));

      await saveDocumentWithTimestamps(
        'assets',
        id,
        {
          id,
          assetTag,
          serialNumber: newAsset.serialNumber.trim().toUpperCase(),
          productId: prod.id,
          sku: prod.sku,
          brand: prod.brand,
          model: prod.model,
          customerId: cust.id,
          customerName: cust.name,
          branchId: newAsset.branchId,
          installationLocation: newAsset.installationLocation.trim(),
          installationDate: newAsset.installationDate,
          warrantyStart: newAsset.installationDate,
          warrantyExpiry: expiry.toISOString().slice(0, 10),
          status: 'Active',
          assignedTechnician: 'Abebe Kebede',
          monthlyPageVolume: Number(newAsset.monthlyPageVolume) || 0,
          compatibleConsumableSkus: prod.compatibleSkus || [],
          createdByUid: uid,
        },
        true,
      );

      await writeAuditLog({
        actorRole: role,
        action: 'REGISTER_HARDWARE_ASSET',
        entityType: 'Asset',
        entityId: id,
        summary: `Registered ${assetTag} (SN: ${newAsset.serialNumber.toUpperCase()}) at ${cust.name}.`,
      });
      setShowRegisterAsset(false);
      setFeedback(`Registered asset ${assetTag} (${newAsset.serialNumber.toUpperCase()}).`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register asset.');
    }
  }

  async function handleLogService(e: React.FormEvent) {
    e.preventDefault();
    if (!perms.manageAssetsAndService) {
      setError(`Role ${role} cannot log service records.`);
      return;
    }
    const asset = data.assets.find((a) => a.id === newService.assetId);
    if (!asset) return;

    setError('');
    try {
      const id = makeId('srv');
      await saveDocumentWithTimestamps(
        'serviceRecords',
        id,
        {
          id,
          assetId: asset.id,
          serialNumber: asset.serialNumber,
          customerId: asset.customerId,
          customerName: asset.customerName,
          faultDescription: newService.faultDescription.trim(),
          diagnosis: newService.diagnosis.trim(),
          partsReplaced: newService.partsReplaced.trim(),
          laborCost: Number(newService.laborCost) || 0,
          serviceCost: Number(newService.serviceCost) || 0,
          warrantyClaimStatus: newService.warrantyClaimStatus,
          technicianName: newService.technicianName.trim(),
          serviceDate: newService.serviceDate,
          nextMaintenanceDate: newService.nextMaintenanceDate || newService.serviceDate,
          resolutionStatus: 'Resolved',
          createdByUid: uid,
        },
        true,
      );

      await writeAuditLog({
        actorRole: role,
        action: 'LOG_ASSET_SERVICE',
        entityType: 'ServiceRecord',
        entityId: id,
        summary: `Logged service ticket for SN ${asset.serialNumber} (${asset.customerName}).`,
      });
      setShowLogService(false);
      setFeedback(`Recorded service history entry for ${asset.serialNumber}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record service ticket.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'assets'
              ? 'Hardware Asset Register & Refresh Intelligence'
              : mode === 'warranty'
                ? 'Warranty Lifecycle & Expiry Intelligence'
                : 'Service & Maintenance History'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'assets'
              ? 'Serial-level ownership, QR asset tags, customer fleet tracking, and deterministic hardware refresh scoring.'
              : mode === 'warranty'
                ? 'Automated 90 / 60 / 30 / 7-day warranty expiry tiers, expired coverage detection, and recurring claim monitoring.'
                : 'Chronological repair logs, parts replaced, labor costs, and warranty claim tracking.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {perms.manageAssetsAndService && mode !== 'service' && (
            <button
              type="button"
              onClick={() => setShowRegisterAsset(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Asset
            </button>
          )}
          {perms.manageAssetsAndService && (
            <button
              type="button"
              onClick={() => setShowLogService(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              Log Service Ticket
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Which customer assets have warranties expiring within 90 days, repeated service tickets, or qualify for hardware refresh replacement?',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Asset AI Assistant
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      {mode !== 'service' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Lookup by Serial Number (e.g., CN8500-2021-1044), Asset Tag, Customer, Model, or Location..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <select
              value={warrantyTierFilter}
              onChange={(e) => setWarrantyTierFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Warranty Tiers</option>
              <option value="expiring">Expiring Within 90 Days</option>
              <option value="Expired">Expired Warranty</option>
              <option value="7-Day Critical">7-Day Critical</option>
              <option value="30-Day Urgent">30-Day Urgent</option>
              <option value="60-Day Upcoming">60-Day Upcoming</option>
              <option value="Active">Active Coverage</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Serial / Tag</th>
                    <th className="py-3 px-3 font-medium">Hardware Model</th>
                    <th className="py-3 px-3 font-medium">Customer &amp; Location</th>
                    <th className="py-3 px-3 font-medium">Warranty Status</th>
                    <th className="py-3 px-3 font-medium text-right">Services</th>
                    <th className="py-3 px-3 font-medium">Refresh Priority</th>
                    <th className="py-3 px-4 font-medium text-right">QR / History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {evaluatedAssets.map(({ asset, eval: ev }) => (
                    <tr key={asset.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">{asset.serialNumber}</div>
                        <div className="font-mono text-[11px] text-slate-400">{asset.assetTag}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900">{asset.model}</div>
                        <div className="text-slate-500">{asset.brand} · {asset.sku}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900">{asset.customerName}</div>
                        <div className="text-slate-500">{asset.installationLocation}</div>
                      </td>
                      <td className="py-3 px-3 tabular-nums">
                        <div
                          className={`font-medium ${
                            ev.alertTier === 'Expired' || ev.alertTier === '7-Day Critical'
                              ? 'text-red-700'
                              : ev.alertTier === '30-Day Urgent' || ev.alertTier === '60-Day Upcoming'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {ev.alertTier}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          Exp {asset.warrantyExpiry} ({ev.daysUntilExpiry}d)
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <div>{ev.serviceCount}</div>
                        <div className="text-[11px] text-slate-400">${ev.totalServiceCost}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div
                          className={`font-medium ${
                            ev.refreshPriority === 'Urgent Refresh'
                              ? 'text-red-700'
                              : ev.refreshPriority === 'Plan Upgrade'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {ev.refreshPriority}
                        </div>
                        <div className="text-[11px] text-slate-400 max-w-[200px] truncate">
                          {ev.refreshReason}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openQrModal(asset)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          QR
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedAssetId(asset.id)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                        >
                          Timeline
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {selectedAsset && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Chronological Service History · {selectedAsset.serialNumber} ({selectedAsset.customerName})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Installed {selectedAsset.installationDate} · {selectedAsset.installationLocation}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAssetId(null)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Close
                </button>
              </div>
              {selectedAssetServices.length === 0 ? (
                <p className="text-xs text-slate-500">No service interventions recorded for this serial number.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {selectedAssetServices.map((srv) => (
                    <div key={srv.id} className="py-3 flex justify-between gap-4">
                      <div>
                        <div className="font-semibold text-slate-900">{srv.faultDescription}</div>
                        <div className="text-slate-600 mt-0.5">
                          Diagnosis: {srv.diagnosis || 'N/A'} · Parts: {srv.partsReplaced || 'None'}
                        </div>
                        <div className="text-slate-400 mt-0.5">
                          Tech: {srv.technicianName} · {srv.warrantyClaimStatus}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div>{srv.serviceDate}</div>
                        <div className="text-slate-600">
                          ${(srv.laborCost + srv.serviceCost).toLocaleString()}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'service' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-3 font-medium">Serial #</th>
                  <th className="py-3 px-3 font-medium">Customer</th>
                  <th className="py-3 px-3 font-medium">Fault &amp; Diagnosis</th>
                  <th className="py-3 px-3 font-medium">Technician</th>
                  <th className="py-3 px-3 font-medium">Warranty Claim</th>
                  <th className="py-3 px-4 font-medium text-right">Total Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.serviceRecords.map((srv) => (
                  <tr key={srv.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono tabular-nums">{srv.serviceDate}</td>
                    <td className="py-3 px-3 font-mono font-semibold text-slate-900">{srv.serialNumber}</td>
                    <td className="py-3 px-3 font-medium text-slate-800">{srv.customerName}</td>
                    <td className="py-3 px-3 max-w-md">
                      <div className="font-medium text-slate-900">{srv.faultDescription}</div>
                      <div className="text-slate-500">{srv.diagnosis} · Parts: {srv.partsReplaced}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-600">{srv.technicianName}</td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-medium ${
                          srv.warrantyClaimStatus === 'Out of Warranty' ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {srv.warrantyClaimStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      ${(srv.laborCost + srv.serviceCost).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* QR Code Label Modal */}
      {qrAsset && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full p-6 text-center space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Asset Tag &amp; Serial QR Code</h3>
            <img
              src={qrAsset.dataUrl}
              alt={`QR code for ${qrAsset.asset.serialNumber}`}
              className="mx-auto border border-slate-200 rounded-md"
            />
            <div className="text-xs space-y-1">
              <div className="font-mono font-semibold text-slate-900">{qrAsset.asset.serialNumber}</div>
              <div className="text-slate-600">{qrAsset.asset.model} · {qrAsset.asset.assetTag}</div>
              <div className="text-slate-500">{qrAsset.asset.customerName}</div>
            </div>
            <button
              type="button"
              onClick={() => setQrAsset(null)}
              className="w-full px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Register Asset Modal */}
      {showRegisterAsset && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRegisterAsset}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Register Hardware Asset</h3>
              <button type="button" onClick={() => setShowRegisterAsset(false)} className="text-slate-500">
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Serial Number</label>
                <input
                  required
                  type="text"
                  value={newAsset.serialNumber}
                  onChange={(e) => setNewAsset((p) => ({ ...p, serialNumber: e.target.value }))}
                  placeholder="CN8500-2026-9001"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Catalog Model</label>
                <select
                  value={newAsset.productId}
                  onChange={(e) => setNewAsset((p) => ({ ...p, productId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                >
                  {data.products
                    .filter((p) => !p.category.includes('Toner') && !p.category.includes('Ink'))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.model} ({p.sku})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Customer</label>
                <select
                  value={newAsset.customerId}
                  onChange={(e) => setNewAsset((p) => ({ ...p, customerId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                >
                  {data.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Installation Location</label>
                <input
                  required
                  type="text"
                  value={newAsset.installationLocation}
                  onChange={(e) => setNewAsset((p) => ({ ...p, installationLocation: e.target.value }))}
                  placeholder="Branch Floor 3"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Install Date</label>
                <input
                  type="date"
                  value={newAsset.installationDate}
                  onChange={(e) => setNewAsset((p) => ({ ...p, installationDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Warranty Months</label>
                <input
                  type="number"
                  min={6}
                  max={60}
                  value={newAsset.warrantyMonths}
                  onChange={(e) => setNewAsset((p) => ({ ...p, warrantyMonths: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRegisterAsset(false)}
                className="px-3 py-2 border border-slate-200 rounded-md"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-white bg-blue-700 rounded-md">
                Register Asset
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Log Service Ticket Modal */}
      {showLogService && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleLogService}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Log Service &amp; Maintenance Record</h3>
              <button type="button" onClick={() => setShowLogService(false)} className="text-slate-500">
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Target Hardware Asset</label>
                <select
                  value={newService.assetId}
                  onChange={(e) => setNewService((p) => ({ ...p, assetId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                >
                  {data.assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.serialNumber} — {a.model} ({a.customerName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Fault Description</label>
                <input
                  required
                  type="text"
                  value={newService.faultDescription}
                  onChange={(e) => setNewService((p) => ({ ...p, faultDescription: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Technician</label>
                <input
                  required
                  type="text"
                  value={newService.technicianName}
                  onChange={(e) => setNewService((p) => ({ ...p, technicianName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Warranty Claim Status</label>
                <select
                  value={newService.warrantyClaimStatus}
                  onChange={(e) =>
                    setNewService((p) => ({
                      ...p,
                      warrantyClaimStatus: e.target.value as typeof p.warrantyClaimStatus,
                    }))
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                >
                  <option value="Covered Under Warranty">Covered Under Warranty</option>
                  <option value="Out of Warranty">Out of Warranty</option>
                  <option value="Claim Pending">Claim Pending</option>
                  <option value="Resolved">Resolved</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Labor Cost ($)</label>
                <input
                  type="number"
                  min={0}
                  value={newService.laborCost}
                  onChange={(e) => setNewService((p) => ({ ...p, laborCost: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Parts / Service Cost ($)</label>
                <input
                  type="number"
                  min={0}
                  value={newService.serviceCost}
                  onChange={(e) => setNewService((p) => ({ ...p, serviceCost: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowLogService(false)}
                className="px-3 py-2 border border-slate-200 rounded-md"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-white bg-blue-700 rounded-md">
                Save Service Ticket
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
