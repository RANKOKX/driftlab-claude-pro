import * as THREE from 'three';

/*
 * Éclairage simple, pour les textures « Simples ». Une matière réaliste calcule, pour chaque pixel et chaque lampe, comment la lumière rebondit entre des
 * facettes microscopiques. Sur un mur, un trottoir ou un tableau de bord, presque tout ce travail aboutit à la même couleur : on garde la lumière reçue,
 * et seuls les vitres et les métaux polis lisent encore leur reflet. La carrosserie et ses vitres, elles, gardent toujours le calcul complet.
 */

const PARS = /* glsl */ `
#ifdef LITE
  void RE_Direct_Lite( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    vec3 irradiance = saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color;
    reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );
    if ( material.roughness < 0.5 ) {
      // éclat du soleil sur une vitre ou un métal poli
      vec3 h = normalize( directLight.direction + geometryViewDir );
      float a = pow2( max( material.roughness, 0.06 ) ), a2 = a * a, nh = saturate( dot( geometryNormal, h ) ), lh = saturate( dot( directLight.direction, h ) ), d = nh * nh * ( a2 - 1.0 ) + 1.0;
      reflectedLight.directSpecular += irradiance * material.specularColorBlended * ( 0.25 * RECIPROCAL_PI * a2 / ( d * d * max( lh * lh, 0.1 ) ) );
    }
  }
  void RE_IndirectDiffuse_Lite( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );
  }
  void RE_IndirectSpecular_Lite( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    float f = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), s = 1.0 - material.roughness;
    f *= f;
    reflectedLight.indirectSpecular += radiance * ( material.specularColorBlended + s * s * f * f );
    reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );
  }
  #undef RE_Direct
  #undef RE_IndirectDiffuse
  #undef RE_IndirectSpecular
  #define RE_Direct RE_Direct_Lite
  #define RE_IndirectDiffuse RE_IndirectDiffuse_Lite
  #define RE_IndirectSpecular RE_IndirectSpecular_Lite
#endif
`;

/** Lecture de la table des reflets : inutile en éclairage simple. */
const TABLE = /#ifdef STANDARD(\s+float dotNVms)/;
const READ = 'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';

let ready: boolean | null = null;
/**
 * Ajoute la version simple au calcul de lumière de three.js, une fois. Elle ne sert qu'aux matières qui définissent LITE.
 * @returns faux si cette version de three.js est écrite autrement : rien n'est alors modifié, et tout le monde garde le calcul complet.
 */
export function installLite(): boolean {
  if (ready !== null) return ready;
  const S = THREE.ShaderChunk as unknown as Record<string, string>;
  const [begin, maps, pars] = [S.lights_fragment_begin, S.lights_fragment_maps, S.lights_physical_pars_fragment];
  if (!TABLE.test(begin ?? '') || !maps?.includes(READ) || !pars?.includes('#define RE_IndirectSpecular')) return (ready = false);
  S.lights_fragment_begin = begin.replace(TABLE, '#if defined( STANDARD ) && ! defined( LITE )$1');
  S.lights_fragment_maps = maps.replace(
    READ,
    `vec3 iblRadiance;
		#ifdef LITE
			// surface mate : la lumière d'ambiance, déjà lue, suffit
			if ( material.roughness > 0.5 ) iblRadiance = iblIrradiance * RECIPROCAL_PI; else iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		#else
			iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif`,
  );
  S.lights_physical_pars_fragment = pars + PARS;
  return (ready = true);
}

/** Cette matière peut-elle passer à l'éclairage simple ? Pas celles qui ont un vernis, un film irisé ou une transparence calculée. */
export function canLite(m: THREE.Material): m is THREE.MeshStandardMaterial {
  const p = m as THREE.MeshPhysicalMaterial;
  return !!p.isMeshStandardMaterial && !((p.clearcoat ?? 0) > 0) && !((p.iridescence ?? 0) > 0) && !((p.transmission ?? 0) > 0) && !((p.sheen ?? 0) > 0) && !((p.anisotropy ?? 0) > 0);
}
