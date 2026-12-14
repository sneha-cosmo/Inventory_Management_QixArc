import React, { useState } from 'react';
import { Plus, Store, AlertTriangle, Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { InventoryItem, Staff, Warehouse } from '../types';
import { Language, LOCALES, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { can, getPermissionDeniedTooltip } from '../rules/permissions';
import { validateGstin } from '../rules/tax';

export default function WarehousesPage({
  warehouses,
  inventory,
  onAddWarehouse,
  onUpdateWarehouse,
  onStockAllocation,
  currentUser,
  language = 'en'
}: {
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  onAddWarehouse: (w: Warehouse) => void;
  onUpdateWarehouse?: (w: Warehouse) => void;
  onStockAllocation?: (warehouseId: string, trigger: HTMLElement) => void;
  currentUser?: Staff;
  language?: Language;
}) {
  const [open, setOpen] = useState(false);
  const canManage = can(currentUser, 'manageWarehouses');
  const tooltipText = getPermissionDeniedTooltip('manageWarehouses', language);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [newCity, setNewCity] = useState('');

  const [editingWh, setEditingWh] = useState<Warehouse | null>(null);
  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [gstinError, setGstinError] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [stateName, setStateName] = useState('');
  const [pin, setPin] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!can(currentUser, 'manageWarehouses')) return;
    onAddWarehouse({
      id: `wh-${AppClock.getCurrentDate().getTime()}`,
      name,
      location,
      city: newCity.trim() || location.trim()
    });
    setOpen(false);
    setName('');
    setLocation('');
    setNewCity('');
  };

  const handleOpenEdit = (wh: Warehouse) => {
    setEditingWh(wh);
    setLegalName(wh.legalName || wh.name || '');
    setGstin(wh.gstin || '');
    setGstinError(null);
    setAddress(wh.addressLines?.join(', ') || wh.location || '');
    setCity(wh.city || '');
    setStateCode(wh.stateCode || '');
    setStateName(wh.state || '');
    setPin(wh.pin || '');
  };

  const handleSaveDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWh) return;

    const normalizedGstin = gstin.trim().toUpperCase();
    const gstinCheck = validateGstin(normalizedGstin);
    if (!gstinCheck.valid) {
      setGstinError(gstinCheck.reason || 'Invalid 15-character GSTIN.');
      return;
    }
    setGstinError(null);

    const addressLines = address.split('\n').map(l => l.trim()).filter(Boolean);
    if (addressLines.length === 0 && address.trim()) {
      addressLines.push(address.trim());
    }

    const isComplete = Boolean(
      normalizedGstin &&
      addressLines.length > 0 &&
      city.trim() &&
      stateCode.trim() &&
      pin.trim()
    );

    const updated: Warehouse = {
      ...editingWh,
      legalName: legalName.trim() || editingWh.name,
      gstin: normalizedGstin,
      addressLines,
      city: city.trim(),
      stateCode: stateCode.trim(),
      state: stateName.trim() || undefined,
      pin: pin.trim(),
      isIncomplete: !isComplete
    };

    onUpdateWarehouse?.(updated);
    setEditingWh(null);
  };

  return (
    <div className="space-y-6">
      <div className="inv-operation-bar justify-end">
        <Dialog open={open && canManage} onOpenChange={(isOpen) => { if (canManage) setOpen(isOpen); }}>
          {canManage ? (
            <DialogTrigger render={<Button className="bg-indigo-600 text-white rounded-xl font-bold" />}>
              <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய கிடங்கைச் சேர்க்க' : 'Add Warehouse'}
            </DialogTrigger>
          ) : (
            <div className="relative group inline-block" title={tooltipText}>
              <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl font-bold">
                <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய கிடங்கைச் சேர்க்க' : 'Add Warehouse'}
              </Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {tooltipText}
              </div>
            </div>
          )}
          <DialogContent>
            <form onSubmit={handleSubmit}>
              <DialogHeader><DialogTitle>{language === 'ta' ? 'புதிய கிடங்கு சேர்க்க' : 'Add New Warehouse'}</DialogTitle></DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2"><Label>{tText('Warehouse Name', language)}</Label><Input value={name} onChange={e => setName(e.target.value)} required /></div>
                <div className="space-y-2"><Label>{language === 'ta' ? 'இருப்பிடம்' : 'Location'}</Label><Input value={location} onChange={e => setLocation(e.target.value)} required /></div>
                <div className="space-y-2"><Label>{language === 'ta' ? 'நகரம்' : 'City (for E-Invoice Loc)'}</Label><Input value={newCity} onChange={e => setNewCity(e.target.value)} placeholder="e.g. Mumbai" required /></div>
              </div>
              <DialogFooter><Button type="submit" className="w-full bg-indigo-600 text-white font-bold">{language === 'ta' ? 'உருவாக்கு' : 'Create Warehouse'}</Button></DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="inv-location-grid">
        {warehouses.map(wh => {
          const isIncomplete = wh.isIncomplete || (!wh.gstin || !wh.addressLines || wh.addressLines.length === 0 || !wh.stateCode || !wh.pin);
          return (
            <Card key={wh.id} className={`inv-location-card ${isIncomplete ? 'border-amber-300 bg-amber-50/10' : 'border-gray-200'}`}>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>{wh.name}</CardTitle>
                    {isIncomplete && (
                      <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-bold">
                        {language === 'ta' ? 'முழுமையற்றது' : 'Incomplete'}
                      </Badge>
                    )}
                  </div>
                  <CardDescription>{wh.location}</CardDescription>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {onStockAllocation && (
                    <Button type="button" variant="outline" size="icon"
                      aria-label={LOCALES[language]['stockAllocation.title'] + ' · ' + wh.name}
                      title={LOCALES[language]['stockAllocation.title']}
                      onClick={event => onStockAllocation(wh.id, event.currentTarget)}>
                      <Layers3 size={16} aria-hidden="true" />
                    </Button>
                  )}
                  <div className="inv-location-icon"><Store aria-hidden="true" size={24} /></div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {isIncomplete && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-xs font-bold text-amber-900">
                          {language === 'ta' ? 'முழுமையற்ற கிடங்கு' : 'Incomplete Warehouse'}
                        </p>
                        <p className="text-[11px] text-amber-700 leading-tight mt-0.5">
                          {language === 'ta'
                            ? 'GSTIN, முகவரி, மாநிலக் குறியீடு அல்லது அஞ்சல் குறியீடு இல்லை. இ-வே பில் உருவாக்க விவரங்களை முடிக்கவும்.'
                            : 'Missing GSTIN, address, state code, or PIN. Complete details to enable statutory compliance and e-way bill generation.'}
                        </p>
                      </div>
                    </div>
                    {canManage ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs h-7 border-amber-300 text-amber-800 hover:bg-amber-100 font-bold shrink-0 self-start sm:self-auto"
                        onClick={() => handleOpenEdit(wh)}
                      >
                        {language === 'ta' ? 'விவரங்களை முடிக்க' : 'Complete Details'}
                      </Button>
                    ) : (
                      <div className="relative group inline-block" title={tooltipText}>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled
                          className="text-xs h-7 border-slate-200 text-slate-400 cursor-not-allowed opacity-60 font-bold shrink-0 self-start sm:self-auto"
                        >
                          {language === 'ta' ? 'விவரங்களை முடிக்க' : 'Complete Details'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-sm font-bold text-gray-500 uppercase tracking-wider">{language === 'ta' ? 'விரைவான புள்ளிவிவரங்கள்' : 'Quick Stats'}</p>
                  <div className="flex justify-between text-sm">
                    <span>{language === 'ta' ? 'மொத்த பொருட்கள்:' : 'Total Items:'}</span>
                    <span className="font-bold">{inventory.length}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>{language === 'ta' ? 'திறன் நிலை:' : 'Capacity:'}</span>
                    <span className="text-green-600 font-bold">{language === 'ta' ? 'உகந்தது' : 'Optimal'}</span>
                  </div>
                  {wh.gstin && (
                    <div className="flex justify-between text-sm">
                      <span className="text-slate-500">GSTIN:</span>
                      <span className="font-mono text-xs font-bold text-indigo-900">{wh.gstin}</span>
                    </div>
                  )}
                  {wh.stateCode && (
                    <div className="flex justify-between text-sm">
                      <span className="text-slate-500">State Code:</span>
                      <span className="font-bold text-slate-700">{wh.stateCode} {wh.state ? `(${wh.state})` : ''}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {editingWh && (
        <Dialog open={Boolean(editingWh)} onOpenChange={(isOpen) => !isOpen && setEditingWh(null)}>
          <DialogContent className="sm:max-w-[480px]">
            <form onSubmit={handleSaveDetails}>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Store className="text-indigo-600 w-5 h-5" />
                  {language === 'ta' ? 'கிடங்கு விவரங்களை முடிக்கவும்' : 'Complete Warehouse Details'}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  {language === 'ta'
                    ? 'சட்டபூர்வ GST மற்றும் இ-வே பில் தகவல்களை பூர்த்தி செய்யவும்.'
                    : 'Enter GSTIN, structured address, state code and PIN to complete this warehouse.'}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 py-3 text-xs">
                <div className="space-y-1">
                  <Label className="text-xs">Legal / Trade Name *</Label>
                  <Input
                    value={legalName}
                    onChange={e => setLegalName(e.target.value)}
                    placeholder="e.g. InvPredict Textiles Ltd - Central Depot"
                    required
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">GSTIN (15 characters) *</Label>
                  <Input
                    value={gstin}
                    onChange={e => {
                      setGstin(e.target.value.toUpperCase());
                      if (gstinError) setGstinError(null);
                    }}
                    placeholder="e.g. 27AAAAA0000A1Z2"
                    maxLength={15}
                    required
                    className="h-8 text-xs font-mono"
                  />
                  {gstinError && <p className="text-[11px] text-red-600 font-medium">{gstinError}</p>}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Address Lines *</Label>
                  <Input
                    value={address}
                    onChange={e => setAddress(e.target.value)}
                    placeholder="e.g. Plot 42, Industrial Area, Andheri East"
                    required
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">City (NIC SellerDtls.Loc) *</Label>
                  <Input
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    placeholder="e.g. Mumbai"
                    required
                    className="h-8 text-xs"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">State Code (2 digits) *</Label>
                    <Input
                      value={stateCode}
                      onChange={e => setStateCode(e.target.value)}
                      placeholder="e.g. 27"
                      maxLength={2}
                      required
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">State Name</Label>
                    <Input
                      value={stateName}
                      onChange={e => setStateName(e.target.value)}
                      placeholder="Maharashtra"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">PIN Code (6 digits) *</Label>
                    <Input
                      value={pin}
                      onChange={e => setPin(e.target.value)}
                      placeholder="400093"
                      maxLength={6}
                      required
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <DialogFooter className="mt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditingWh(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                  Save & Complete Warehouse
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
