'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useFieldArray } from 'react-hook-form';
import { toast } from 'sonner';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { formatMoney } from '@/lib/formatting/money';
import { saveProductAction, uploadProductImageAction } from '@/server/actions/product-actions';

interface Option {
  id: string;
  name: string;
}

export interface ProductFormValues {
  id?: string;
  name: string;
  sku: string;
  categoryId: string;
  brandId: string;
  description: string;
  basePrice: string;
  baseDiscountPrice: string;
  baseCost: string;
  unitOfMeasure: string;
  lowStockAlert: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  isActive: boolean;
  hasVariants: boolean;
  variants: Array<{
    id?: string;
    sku: string;
    name: string;
    priceOverride: string;
    discountPriceOverride: string;
    costOverride: string;
    barcode: string;
    isActive: boolean;
    attributes: Array<{ attributeId: string; value: string }>;
  }>;
  images: Array<{ mediaId?: string | null; externalUrl?: string | null; altText?: string | null; preview?: string }>;
}

const EMPTY_VARIANT: ProductFormValues['variants'][number] = {
  sku: '',
  name: '',
  priceOverride: '',
  discountPriceOverride: '',
  costOverride: '',
  barcode: '',
  isActive: true,
  attributes: [],
};

export function ProductForm({
  initial,
  categories,
  brands,
  attributes,
}: {
  initial?: Partial<ProductFormValues>;
  categories: Option[];
  brands: Option[];
  attributes: Option[];
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const editedSkus = useRef(new Set<number>());
  const editedBarcodes = useRef(new Set<number>());
  const existingVariantCount = useRef(initial?.variants?.length ?? 0);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ProductFormValues>({
    defaultValues: {
      name: '',
      sku: '',
      categoryId: '',
      brandId: '',
      description: '',
      basePrice: '',
      baseDiscountPrice: '',
      baseCost: '0',
      unitOfMeasure: 'pcs',
      lowStockAlert: '',
      status: 'ACTIVE',
      isActive: true,
      hasVariants: false,
      variants: [{ ...EMPTY_VARIANT }],
      images: [],
      ...initial,
    },
  });

  const { fields: variants, append, remove } = useFieldArray({ control, name: 'variants' });
  const productSku = watch('sku');
  const hasVariants = watch('hasVariants');
  const images = watch('images');
  const basePrice = watch('basePrice');
  const baseDiscountPrice = watch('baseDiscountPrice');

  // Generate editable identifiers for new variants. Once an operator types into a field,
  // automatic changes stop so their explicit value is never overwritten.
  useEffect(() => {
    if (!productSku) return;
    for (let index = existingVariantCount.current; index < variants.length; index++) {
      const generatedSku = hasVariants ? `${productSku}-${index + 1}` : productSku;
      if (!editedSkus.current.has(index)) setValue(`variants.${index}.sku`, generatedSku);
      if (!editedBarcodes.current.has(index)) setValue(`variants.${index}.barcode`, `${generatedSku}-B`);
    }
  }, [hasVariants, productSku, variants.length, setValue, initial?.id]);

  const onUpload = async (file: File) => {
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    const result = await uploadProductImageAction(formData);
    setUploading(false);
    if (result.ok) {
      setValue('images', [...(images ?? []), { mediaId: result.data.mediaId, preview: result.data.url }]);
      toast.success('Image uploaded.');
    } else {
      toast.error(result.message);
    }
  };

  const addExternal = () => {
    if (!/^https?:\/\//.test(imageUrl)) {
      toast.error('Enter a full http(s) image URL.');
      return;
    }
    setValue('images', [...(images ?? []), { externalUrl: imageUrl, preview: imageUrl }]);
    setImageUrl('');
  };

  const onSubmit = async (values: ProductFormValues) => {
    setServerError(null);
    const result = await saveProductAction({
      id: values.id,
      name: values.name,
      sku: values.sku,
      categoryId: values.categoryId || null,
      brandId: values.brandId || null,
      description: values.description || null,
      basePrice: values.basePrice,
      baseDiscountPrice: values.baseDiscountPrice || null,
      baseCost: values.baseCost || '0',
      unitOfMeasure: values.unitOfMeasure || 'pcs',
      lowStockAlert: values.lowStockAlert || null,
      status: values.status,
      isActive: values.isActive,
      hasVariants: values.hasVariants,
      variants: values.variants.map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        name: variant.name || undefined,
        priceOverride: variant.priceOverride || null,
        discountPriceOverride: variant.discountPriceOverride || null,
        costOverride: variant.costOverride || null,
        barcode: variant.barcode || undefined,
        isActive: variant.isActive,
        attributes: variant.attributes.filter((a) => a.attributeId && a.value),
      })),
      images: (values.images ?? []).map((image) => ({
        mediaId: image.mediaId ?? null,
        externalUrl: image.externalUrl ?? null,
        altText: image.altText ?? null,
      })),
    });

    if (!result.ok) {
      setServerError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    router.push(`/products/${result.data.productId}`);
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 lg:grid-cols-3" noValidate>
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Product name" required error={errors.name?.message} className="sm:col-span-2">
                <Input {...register('name', { required: 'Product name is required' })} placeholder="e.g. Cotton Panjabi" />
              </Field>
              <Field label="Product SKU" required error={errors.sku?.message}>
                <Input {...register('sku', { required: 'SKU is required' })} placeholder="e.g. PNJ-001" className="font-mono" />
              </Field>
              <Field label="Unit of measure">
                <Select {...register('unitOfMeasure')}>
                  <option value="pcs">Pieces</option>
                  <option value="kg">Kilograms</option>
                  <option value="gm">Grams</option>
                  <option value="m">Metres</option>
                  <option value="set">Sets</option>
                  <option value="box">Box</option>
                </Select>
              </Field>
              <Field label="Category">
                <Select {...register('categoryId')}>
                  <option value="">Uncategorised</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Brand">
                <Select {...register('brandId')}>
                  <option value="">No brand</option>
                  {brands.map((brand) => (
                    <option key={brand.id} value={brand.id}>
                      {brand.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Description" className="sm:col-span-2">
                <Textarea {...register('description')} rows={3} placeholder="Optional product description" />
              </Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pricing & stock</CardTitle>
            <CardDescription>Prices are the defaults for every variant unless a variant overrides them.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Regular price" required error={errors.basePrice?.message}>
                <Input {...register('basePrice', { required: 'Price is required' })} inputMode="decimal" placeholder="0.00" />
              </Field>
              <Field label="Discount price">
                <Input {...register('baseDiscountPrice')} inputMode="decimal" placeholder="optional" />
              </Field>
              <Field label="Cost price">
                <Input {...register('baseCost')} inputMode="decimal" placeholder="0.00" />
              </Field>
              <Field label="Low stock alert at">
                <Input {...register('lowStockAlert')} inputMode="decimal" placeholder="optional" />
              </Field>
            </div>
            {Number(baseDiscountPrice) > 0 && Number(baseDiscountPrice) >= Number(basePrice) ? (
              <Alert variant="warning">The discount price is not below the regular price, so it will be ignored as a discount.</Alert>
            ) : null}
            <p className="text-xs text-muted-foreground">
              The cost price seeds the first variant&apos;s opening cost. Weighted-average cost takes over once stock is received
              through a purchase.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Variants</CardTitle>
              <CardDescription>
                {hasVariants ? 'Each variant is priced and stocked separately. SKU and barcode are generated and remain editable.' : 'Single-variant product — SKU and barcode default from the product SKU and remain editable.'}
              </CardDescription>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={hasVariants}
                onCheckedChange={(checked) => setValue('hasVariants', checked === true)}
                aria-label="This product has multiple variants"
              />
              Multiple variants
            </label>
          </CardHeader>
          <CardContent className="space-y-2">
            {variants.map((variant, index) => (
              <div key={variant.id} className="rounded-md border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Variant {index + 1}</span>
                  {variants.length > 1 ? (
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(index)} aria-label="Remove variant">
                      <Trash2 className="size-3.5 text-muted-foreground" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Variant SKU" required>
                    <Input
                      {...register(`variants.${index}.sku`, { required: true, onChange: () => editedSkus.current.add(index) })}
                      placeholder={index === 0 && !hasVariants ? 'matches product SKU' : 'e.g. PNJ-001-RED-M'}
                      className="font-mono"
                    />
                  </Field>
                  <Field label="Variant name">
                    <Input {...register(`variants.${index}.name`)} placeholder="e.g. Red / Medium" />
                  </Field>
                  <Field label="Price override">
                    <Input {...register(`variants.${index}.priceOverride`)} inputMode="decimal" placeholder={`inherits ${formatMoney(basePrice || 0)}`} />
                  </Field>
                  <Field label="Discount price override">
                    <Input {...register(`variants.${index}.discountPriceOverride`)} inputMode="decimal" placeholder="inherits" />
                  </Field>
                  <Field label="Cost override">
                    <Input {...register(`variants.${index}.costOverride`)} inputMode="decimal" placeholder="inherits" />
                  </Field>
                  <Field label="Barcode">
                    <Input {...register(`variants.${index}.barcode`, { onChange: () => editedBarcodes.current.add(index) })} placeholder="automatic, editable" className="font-mono" />
                  </Field>
                </div>

                {hasVariants && attributes.length > 0 ? (
                  <div className="mt-2 space-y-2 rounded bg-muted/40 p-2">
                    <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">Attributes</p>
                    {[0, 1].map((attrIndex) => (
                      <div key={attrIndex} className="grid gap-2 sm:grid-cols-2">
                        <Select {...register(`variants.${index}.attributes.${attrIndex}.attributeId` as const)}>
                          <option value="">Select attribute…</option>
                          {attributes.map((attribute) => (
                            <option key={attribute.id} value={attribute.id}>
                              {attribute.name}
                            </option>
                          ))}
                        </Select>
                        <Input
                          {...register(`variants.${index}.attributes.${attrIndex}.value` as const)}
                          placeholder="Value (e.g. Red)"
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => append({ ...EMPTY_VARIANT })}
            >
              <Plus className="size-3.5" /> Add variant
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Field label="Visibility">
              <Select {...register('status')}>
                <option value="ACTIVE">Active — sellable</option>
                <option value="DRAFT">Draft — not sellable</option>
                <option value="ARCHIVED">Archived</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={watch('isActive')} onCheckedChange={(checked) => setValue('isActive', checked === true)} />
              Available for new orders
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Images</CardTitle>
            <CardDescription>The first image is used as the primary thumbnail.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {images?.length > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {images.map((image, index) => (
                  <div key={`${image.mediaId ?? image.externalUrl}-${index}`} className="group relative aspect-square overflow-hidden rounded border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.preview ?? image.externalUrl ?? ''} alt={image.altText ?? ''} className="size-full object-cover" />
                    {index === 0 ? <Badge className="absolute left-1 top-1 text-[9px]">Primary</Badge> : null}
                    <button
                      type="button"
                      onClick={() => setValue('images', images.filter((_, i) => i !== index))}
                      className="absolute right-1 top-1 rounded bg-background/90 p-0.5 text-destructive opacity-0 transition-opacity group-hover:opacity-100"
                      aria-label="Remove image"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No images yet.</p>
            )}

            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onUpload(file);
                event.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              loading={uploading}
              onClick={() => fileInput.current?.click()}
            >
              {!uploading ? <ImagePlus className="size-3.5" /> : null} Upload image
            </Button>
            <div className="flex gap-1">
              <Input
                value={imageUrl}
                onChange={(event) => setImageUrl(event.target.value)}
                placeholder="or paste an image URL"
                className="h-8 text-xs"
              />
              <Button type="button" variant="outline" size="sm" onClick={addExternal}>
                Add
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-2">
          {serverError ? <Alert variant="destructive">{serverError}</Alert> : null}
          <Button type="submit" className="w-full" loading={isSubmitting}>
            {initial?.id ? 'Save changes' : 'Create product'}
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
  );
}

function Field({
  label,
  required,
  error,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className ?? ''}`}>
      <Label className="text-xs">
        {label}
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </Label>
      {children}
      {error ? <p className="text-2xs text-destructive">{error}</p> : null}
    </div>
  );
}
