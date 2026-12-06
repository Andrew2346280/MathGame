<script>
  let { compact = false } = $props();
</script>

<div class:compact class="brand" aria-label="Element">
  <span class="element-mark" aria-hidden="true"><small>01</small><strong>El</strong></span>
  {#if !compact}<span class="brand-name">element<span class="brand-dot">.</span></span>{/if}
</div>
